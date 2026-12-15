/**
 * The app's calls to its `tickets` contract (`contracts/tickets/`): numbered
 * tickets for one event, each a unique item that a wallet holds.
 *
 * Built on the three general calls of `contract.ts`, as
 * `docs/stellar/contracts.md` says ("Calling it from the page"):
 *
 *  - Readings, nothing signed: {@link readEvent} (the event card: one call),
 *    {@link readTicketsOf} (one wallet's tickets: one call) and
 *    {@link readTicket} (one ticket by its number, for the door: one call).
 *  - Changes, signed in the connected wallet only: {@link buyTicket},
 *    {@link giveTicket}, {@link markTicketUsed} and {@link takeMoney}. Each is
 *    prepared (a trial run on the network, where the contract's refusals show
 *    before anyone signs), signed in the wallet and sent; `onStage` names the
 *    step the page waits for.
 *
 * Every answer is `{ ok: true, ... }` or `{ ok: false, reason, code? }`:
 * `reason` is one of `STELLAR_PROBLEMS`, and `code` is the contract's own
 * number when it said no (`call-refused`). Every answer from the network is
 * checked for its shape; any other shape is `unexpected-answer`.
 *
 * Money is counted in the test money's smallest units, as a `bigint`
 * (`formatTestMoney` writes it for a person). The contract's address comes
 * from its record, through `loadContractRecord('tickets')` on the server;
 * never written here.
 */

import { prepareCall, readContract, sendCall } from './contract.ts';
import type { ContractArgument } from './contract.ts';
import { signWithWallet } from './freighter.ts';
import { isRecord } from './http.ts';
import { isAccountAddress, isContractAddress } from './network.ts';
import type { Endpoints, StellarProblem } from './network.ts';

/** The longest event name the contract keeps: 40 bytes, so never more than 40 characters. */
const MOST_NAME_CHARACTERS = 40;

/** The largest number a ticket can have: the contract counts tickets in 32 bits. */
const LARGEST_TICKET_NUMBER = 4_294_967_295;

/** A call that did not go ahead, and why. `code` is the contract's own number when it refused. */
export type TicketsProblem = { readonly ok: false; readonly reason: StellarProblem; readonly code?: number };

/** The event, as the contract's `event_info` gives it. */
export type EventInfo = {
  readonly name: string;
  /** The organizer's wallet: the only one that marks tickets used and takes the money. */
  readonly owner: string;
  /** The test money's contract, as the contract was published with it. */
  readonly moneyContract: string;
  /** One ticket's price, in the test money's smallest units. */
  readonly price: bigint;
  readonly ticketCount: number;
  readonly sold: number;
  readonly used: number;
  /** Tickets not sold yet. */
  readonly left: number;
  /** The test XLM collected and not yet taken by the owner, in smallest units. */
  readonly moneyWaiting: bigint;
  /** The most tickets one wallet holds. */
  readonly mostPerWallet: number;
};

/** One ticket: its number (from 1), the wallet that holds it and whether it is used. */
export type Ticket = { readonly number: number; readonly holder: string; readonly used: boolean };

export type EventReading = { readonly ok: true; readonly event: EventInfo } | TicketsProblem;

export type TicketsReading = { readonly ok: true; readonly tickets: readonly Ticket[] } | TicketsProblem;

export type TicketReading = { readonly ok: true; readonly ticket: Ticket } | TicketsProblem;

export type PreparedTicketCall = { readonly ok: true; readonly xdr: string } | TicketsProblem;

/** How a change ended. `hash` is set when the change is, or may be, on the network. */
export type TicketChange =
  | { readonly ok: true; readonly hash: string }
  | (TicketsProblem & { readonly hash: string | null });

/** The steps of a change, in order. */
export type TicketStage = 'preparing' | 'approving' | 'sending';

const UNEXPECTED: TicketsProblem = Object.freeze({ ok: false, reason: 'unexpected-answer' });

function problemOf(answer: { readonly reason: StellarProblem; readonly code?: number }): TicketsProblem {
  return answer.code === undefined ? { ok: false, reason: answer.reason } : { ok: false, reason: answer.reason, code: answer.code };
}

/* ------------------------------------------------------------------------ */
/* Shapes                                                                   */
/* ------------------------------------------------------------------------ */

/** A count as the network gives a 32-bit number: a whole number from 0. */
function isCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= LARGEST_TICKET_NUMBER;
}

/** An amount of test money as the network gives it: a `bigint` from 0. */
function isAmount(value: unknown): value is bigint {
  return typeof value === 'bigint' && value >= BigInt(0);
}

function isAddress(value: unknown): value is string {
  return isAccountAddress(value) || isContractAddress(value);
}

/** `event_info`'s answer in the page's own names, or `null` when it is not an event. */
function eventFromAnswer(value: unknown): EventInfo | null {
  if (!isRecord(value)) return null;
  const name = value.event_name;
  const owner = value.owner;
  const moneyContract = value.money_contract;
  const price = value.ticket_price;
  const ticketCount = value.ticket_count;
  const sold = value.tickets_sold;
  const used = value.tickets_used;
  const moneyWaiting = value.money_waiting;
  const mostPerWallet = value.most_per_wallet;
  if (typeof name !== 'string' || name.length === 0 || name.length > MOST_NAME_CHARACTERS) return null;
  if (!isAddress(owner) || !isContractAddress(moneyContract)) return null;
  if (!isAmount(price) || price === BigInt(0)) return null;
  if (!isCount(ticketCount) || ticketCount === 0) return null;
  if (!isCount(sold) || sold > ticketCount) return null;
  if (!isCount(used) || used > sold) return null;
  if (!isAmount(moneyWaiting)) return null;
  if (!isCount(mostPerWallet) || mostPerWallet === 0) return null;
  return { name, owner, moneyContract, price, ticketCount, sold, used, left: ticketCount - sold, moneyWaiting, mostPerWallet };
}

/** One ticket of an answer, or `null` when it is not a ticket. Numbers start at 1. */
function ticketFromAnswer(value: unknown): Ticket | null {
  if (!isRecord(value)) return null;
  const { number, holder, used } = value;
  if (!isCount(number) || number === 0 || !isAddress(holder) || typeof used !== 'boolean') return null;
  return { number, holder, used };
}

/** A ticket's number as the contract takes it, or `null` when it is not a whole number the contract can hold. */
function ticketNumber(number: unknown): ContractArgument | null {
  return isCount(number) ? { type: 'u32', value: BigInt(number) } : null;
}

const address = (value: string): ContractArgument => ({ type: 'address', value });

/* ------------------------------------------------------------------------ */
/* Readings                                                                 */
/* ------------------------------------------------------------------------ */

/** The event card: its name, owner, price and counts. One reading, nothing signed. */
export async function readEvent(contractId: string, endpoints?: Endpoints): Promise<EventReading> {
  const reading = await readContract(contractId, 'event_info', [], endpoints);
  if (!reading.ok) return problemOf(reading);
  const event = eventFromAnswer(reading.value);
  return event === null ? UNEXPECTED : { ok: true, event };
}

/** The tickets that `wallet` (`G...`) holds, smallest number first. One reading, nothing signed. */
export async function readTicketsOf(contractId: string, wallet: string, endpoints?: Endpoints): Promise<TicketsReading> {
  if (!isAccountAddress(wallet)) return { ok: false, reason: 'invalid-address' };
  const reading = await readContract(contractId, 'tickets_of', [address(wallet)], endpoints);
  if (!reading.ok) return problemOf(reading);
  if (!Array.isArray(reading.value)) return UNEXPECTED;
  const tickets: Ticket[] = [];
  for (const item of reading.value) {
    const ticket = ticketFromAnswer(item);
    // Every ticket of the answer is this wallet's, and no number comes twice.
    if (ticket === null || ticket.holder !== wallet || tickets.some((other) => other.number === ticket.number)) return UNEXPECTED;
    tickets.push(ticket);
  }
  tickets.sort((one, other) => one.number - other.number);
  return { ok: true, tickets };
}

/**
 * The ticket with this number: who holds it and whether it is used, for the
 * door. One reading, nothing signed. A number that no ticket has is the
 * contract's refusal 200.
 */
export async function readTicket(contractId: string, number: number, endpoints?: Endpoints): Promise<TicketReading> {
  const asked = ticketNumber(number);
  if (asked === null) return { ok: false, reason: 'invalid-value' };
  const reading = await readContract(contractId, 'ticket', [asked], endpoints);
  if (!reading.ok) return problemOf(reading);
  const ticket = ticketFromAnswer(reading.value);
  return ticket === null || ticket.number !== number ? UNEXPECTED : { ok: true, ticket };
}

/* ------------------------------------------------------------------------ */
/* Changes                                                                  */
/* ------------------------------------------------------------------------ */

async function prepared(
  contractId: string,
  method: string,
  args: readonly ContractArgument[],
  wallet: string,
  endpoints?: Endpoints,
): Promise<PreparedTicketCall> {
  const call = await prepareCall(contractId, method, args, wallet, endpoints);
  return call.ok ? { ok: true, xdr: call.xdr } : problemOf(call);
}

/** A buy of the next numbered ticket, prepared for the buyer's wallet to sign: the price moves to the contract. */
export function prepareBuy(contractId: string, buyer: string, endpoints?: Endpoints): Promise<PreparedTicketCall> {
  return prepared(contractId, 'buy', [address(buyer)], buyer, endpoints);
}

/** A give of ticket `number` from its holder to the wallet `to` (`G...`), prepared for the holder's wallet to sign. */
export async function prepareGive(
  contractId: string,
  from: string,
  to: string,
  number: number,
  endpoints?: Endpoints,
): Promise<PreparedTicketCall> {
  // A friend's wallet, never a contract: a ticket in a contract could not move again.
  if (!isAccountAddress(to)) return { ok: false, reason: 'invalid-address' };
  const given = ticketNumber(number);
  if (given === null) return { ok: false, reason: 'invalid-value' };
  return prepared(contractId, 'transfer', [address(from), address(to), given], from, endpoints);
}

/** The door: ticket `number` marked used, prepared for the owner's wallet to sign. */
export async function prepareMarkUsed(
  contractId: string,
  owner: string,
  number: number,
  endpoints?: Endpoints,
): Promise<PreparedTicketCall> {
  const marked = ticketNumber(number);
  if (marked === null) return { ok: false, reason: 'invalid-value' };
  return prepared(contractId, 'mark_used', [marked], owner, endpoints);
}

/** The collected test XLM sent to the owner, prepared for the owner's wallet to sign. */
export function prepareTakeMoney(contractId: string, owner: string, endpoints?: Endpoints): Promise<PreparedTicketCall> {
  return prepared(contractId, 'take_money', [], owner, endpoints);
}

/**
 * Sends what the wallet signed and waits a bounded time. A change that may
 * still go through is `still-pending` with its `hash`; one that failed on the
 * network keeps its `hash` too. One that the network never took has none.
 *
 * A buy that fails on the network as `call-refused` with no `code` lost a
 * race: another wallet bought the same number first. The price did not move;
 * read the event again and offer the buy again.
 */
export async function sendSignedTicketCall(signedXdr: string, endpoints?: Endpoints): Promise<TicketChange> {
  const sent = await sendCall(signedXdr, endpoints);
  if (sent.ok) return { ok: true, hash: sent.hash };
  const hash = sent.hash ?? null;
  if (sent.status === 'pending') return { ok: false, reason: 'still-pending', hash };
  return { ...problemOf(sent), hash: sent.status === 'failed' ? hash : null };
}

async function prepareSignSend(
  wallet: string,
  prepare: () => Promise<PreparedTicketCall>,
  onStage: (stage: TicketStage) => void,
  endpoints?: Endpoints,
): Promise<TicketChange> {
  onStage('preparing');
  const call = await prepare();
  if (!call.ok) return { ...call, hash: null };
  onStage('approving');
  const signed = await signWithWallet(call.xdr, wallet);
  if (!signed.ok) return { ok: false, reason: signed.reason, hash: null };
  onStage('sending');
  return sendSignedTicketCall(signed.signedXdr, endpoints);
}

const NO_STAGES = (): void => {};

/** The connected wallet buys the next numbered ticket: prepared, signed in that wallet, sent. */
export function buyTicket(
  contractId: string,
  buyer: string,
  onStage: (stage: TicketStage) => void = NO_STAGES,
  endpoints?: Endpoints,
): Promise<TicketChange> {
  return prepareSignSend(buyer, () => prepareBuy(contractId, buyer, endpoints), onStage, endpoints);
}

/** A holder gives ticket `number` to the wallet `to`: prepared, signed in the holder's wallet, sent. */
export function giveTicket(
  contractId: string,
  from: string,
  to: string,
  number: number,
  onStage: (stage: TicketStage) => void = NO_STAGES,
  endpoints?: Endpoints,
): Promise<TicketChange> {
  return prepareSignSend(from, () => prepareGive(contractId, from, to, number, endpoints), onStage, endpoints);
}

/** The owner marks ticket `number` used at the door: prepared, signed in the owner's wallet, sent. */
export function markTicketUsed(
  contractId: string,
  owner: string,
  number: number,
  onStage: (stage: TicketStage) => void = NO_STAGES,
  endpoints?: Endpoints,
): Promise<TicketChange> {
  return prepareSignSend(owner, () => prepareMarkUsed(contractId, owner, number, endpoints), onStage, endpoints);
}

/** The owner takes the collected test XLM: prepared, signed in the owner's wallet, sent. */
export function takeMoney(
  contractId: string,
  owner: string,
  onStage: (stage: TicketStage) => void = NO_STAGES,
  endpoints?: Endpoints,
): Promise<TicketChange> {
  return prepareSignSend(owner, () => prepareTakeMoney(contractId, owner, endpoints), onStage, endpoints);
}
