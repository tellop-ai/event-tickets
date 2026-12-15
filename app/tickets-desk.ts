/**
 * What the tickets page reads from the contract, and when.
 *
 * Plain code with no React in it, so `tests/tickets-desk.test.mjs` can run
 * every reading for real, against calls it hands in:
 *
 *  - as the page opens, one reading of the event, and only of a published
 *    contract (`pageOpened`, which asks once however often it is called);
 *  - the connected wallet's tickets, once a wallet is connected and the event
 *    is there; another wallet starts afresh (`walletSeen`);
 *  - after a change, the event, the wallet's tickets and the wallet's test XLM
 *    once more (`readAgain`, and {@link changeThenRead} for the change itself);
 *  - "Try again" for a reading that failed.
 *
 * Nothing is asked on a timer. An answer that arrives after a newer question
 * was asked is dropped. `tickets-area.tsx` keeps the desk and draws its state.
 */

import type { StellarProblem } from '../lib/stellar/network.ts';
import type { EventReading, Ticket, TicketsReading } from '../lib/stellar/tickets.ts';

import { changedThePage, eventAfterReading, mineAfterReading } from './tickets-view.ts';
import type { EventState, MineState, ReadAgain } from './tickets-view.ts';
import type { WalletSeen } from './wallet-seen.ts';

/** What the page knows, and draws. */
export type DeskState = {
  readonly event: EventState;
  readonly wallet: WalletSeen;
  readonly mine: MineState;
  /** Raised after each change: the wallet card then reads the wallet's test XLM once more. */
  readonly balanceTurn: number;
};

/** The two readings the desk asks for, from `lib/stellar/tickets.ts`. */
export type DeskCalls = {
  readonly readEvent: (contractId: string) => Promise<EventReading>;
  readonly readTicketsOf: (contractId: string, holder: string) => Promise<TicketsReading>;
};

export type TicketsDesk = {
  /** The page opened: reads the event once, when the contract is published. */
  readonly pageOpened: () => void;
  /** The wallet card says where the wallet stands. */
  readonly walletSeen: (wallet: WalletSeen) => void;
  readonly readAgain: ReadAgain;
  readonly tryEventAgain: () => void;
  readonly tryMineAgain: () => void;
};

/** The page's first state: an example before publishing, a reading after. No wallet is known yet. */
export function deskStart(contractId: string | null): DeskState {
  return {
    event: contractId === null ? { kind: 'not-published' } : { kind: 'reading' },
    wallet: { kind: 'checking' },
    mine: { kind: 'none' },
    balanceTurn: 0,
  };
}

/** A desk for the contract at `contractId` (`null` before publishing). `onState` gets each new state to draw. */
export function openDesk(contractId: string | null, calls: DeskCalls, onState: (state: DeskState) => void): TicketsDesk {
  let state = deskStart(contractId);
  let opened = false;
  let eventTurn = 0;
  let mineTurn = 0;
  /** The wallet whose tickets are shown or being read: `null` while there are none to read. */
  let readFor: string | null = null;

  const show = (change: Partial<DeskState>) => {
    state = { ...state, ...change };
    onState(state);
  };

  const holder = () => (state.wallet.kind === 'connected' ? state.wallet.address : null);

  const readEventNow = async () => {
    if (contractId === null) return;
    eventTurn += 1;
    const turn = eventTurn;
    const reading = await calls.readEvent(contractId);
    if (turn !== eventTurn) return;
    show({ event: eventAfterReading(state.event, reading) });
    readMineWhenDue();
  };

  const readMineNow = async (of: string): Promise<readonly Ticket[] | null> => {
    if (contractId === null) return null;
    mineTurn += 1;
    const turn = mineTurn;
    const reading = await calls.readTicketsOf(contractId, of);
    if (turn !== mineTurn) return null;
    show({ mine: mineAfterReading(state.mine, reading) });
    return reading.ok ? reading.tickets : null;
  };

  /** Reads the wallet's tickets when there is a new wallet to read for: connected, and the event is there. */
  const readMineWhenDue = () => {
    const due = state.event.kind === 'read' ? holder() : null;
    if (due === readFor) return;
    readFor = due;
    // An answer still on its way was for the wallet before.
    mineTurn += 1;
    if (due === null) {
      show({ mine: { kind: 'none' } });
      return;
    }
    show({ mine: { kind: 'reading' } });
    void readMineNow(due);
  };

  return {
    pageOpened() {
      if (opened) return;
      opened = true;
      void readEventNow();
    },
    walletSeen(wallet) {
      show({ wallet });
      readMineWhenDue();
    },
    async readAgain() {
      show({ balanceTurn: state.balanceTurn + 1 });
      const of = holder();
      const [, tickets] = await Promise.all([readEventNow(), of === null ? null : readMineNow(of)]);
      return tickets;
    },
    tryEventAgain() {
      if (contractId === null) return;
      show({ event: { kind: 'reading' } });
      void readEventNow();
    },
    tryMineAgain() {
      const of = holder();
      if (contractId === null || of === null) return;
      show({ mine: { kind: 'reading' } });
      void readMineNow(of);
    },
  };
}

/**
 * Runs one change of the contract, then reads the page again once when the
 * change altered what the page shows (it went through, or the contract turned
 * it down). A change that never reached the contract, such as a "no" in the
 * wallet, reads nothing. Answers the change, and the wallet's tickets as read
 * afterwards (`null` when they were not read).
 */
export async function changeThenRead<Change extends { readonly ok: boolean; readonly reason?: StellarProblem }>(
  change: () => Promise<Change>,
  readAgain: ReadAgain,
): Promise<{ readonly change: Change; readonly tickets: readonly Ticket[] | null }> {
  const answer = await change();
  return { change: answer, tickets: changedThePage(answer) ? await readAgain() : null };
}
