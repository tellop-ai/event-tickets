/**
 * The app's calls to its tickets contract (`lib/stellar/tickets.ts`), against
 * the kit's stand-in network (`tests/fixtures/stellar/fake-network.mjs`).
 *
 * Held here:
 *  - the event card is one read-only call of `event_info`, given back in the
 *    page's own names, with money as a `bigint` of smallest units;
 *  - every part of each answer is checked for its shape, each limit exactly on
 *    it and one past it; anything else is `unexpected-answer`;
 *  - a wallet's tickets are one call of `tickets_of(wallet)`, smallest number
 *    first; the door's reading is one call of `ticket(number)`;
 *  - a buy is `buy(buyer)`, a give `transfer(from, to, number)`, the door
 *    `mark_used(number)` and the owner's money `take_money()`, each prepared
 *    for the wallet that signs it, with nothing signed here;
 *  - the contract's refusals come back with their number before anyone signs;
 *  - the door from a wallet that is not the owner's is `needs-another-signature`
 *    and the wallet is never asked;
 *  - a sent change keeps its reference only where it is, or may be, on the
 *    network, and a buy that lost a race is `call-refused` with no number.
 *
 * Nothing reaches the network, and nothing is written to the console.
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { Address, StrKey, xdr } from '@stellar/stellar-sdk';

import { READ_ONLY_SOURCE } from '../lib/stellar/fundraiser.ts';
import {
  buyTicket,
  giveTicket,
  markTicketUsed,
  prepareBuy,
  prepareGive,
  prepareMarkUsed,
  prepareTakeMoney,
  readEvent,
  readTicket,
  readTicketsOf,
  sendSignedTicketCall,
  takeMoney,
} from '../lib/stellar/tickets.ts';
import {
  CONTRACT_ID,
  ENDPOINTS,
  FRIEND,
  WALLET,
  captureConsole,
  diagnosticContractError,
  installFakeNetwork,
  invocationOf,
  ledgerEntriesForAccount,
  readBack,
  scAddress,
  scBool,
  scI128,
  sendAnswer,
  signAs,
  simulationError,
  simulationSuccess,
  sorobanData,
  sourceAccountSignatureEntry,
  testAccount,
  transactionAnswer,
  transactionResult,
} from './fixtures/stellar/fake-network.mjs';

const OWNER = WALLET.publicKey();
const BUYER = FRIEND.publicKey();
const OTHER = testAccount(4).publicKey();
/** A second contract address, standing in for the test money's contract. */
const MONEY = StrKey.encodeContract(Buffer.alloc(32, 5));

const XLM = BigInt(10_000_000);

async function withNetwork(check) {
  const network = installFakeNetwork();
  const quiet = captureConsole();
  try {
    await check(network);
  } finally {
    quiet.restore();
    network.restore();
  }
  assert.deepEqual(quiet.seen, [], 'nothing was written to the console');
  assert.deepEqual(network.unexpected, [], 'every request went to an address the stand-in answers');
}

/* Values as the contract gives them. */
const u32 = (value) => xdr.ScVal.scvU32(value);
const text = (value) => xdr.ScVal.scvString(value);
const list = (items) => xdr.ScVal.scvVec(items);
/** A struct: a map with its field names as symbols, in the order the network keeps them. */
function struct(fields) {
  return xdr.ScVal.scvMap(
    Object.keys(fields).sort().map((name) => new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol(name), val: fields[name] })),
  );
}
const xdrOf = (values) => values.map((value) => value.toXDR('base64'));

/** `event_info`'s answer: 100 tickets at 5 test XLM, 12 sold, 3 used, 60 test XLM waiting. `overrides` replaces fields. */
function eventAnswer(overrides = {}) {
  return struct({
    event_name: text('Violet Night Live'),
    owner: scAddress(OWNER),
    money_contract: scAddress(MONEY),
    ticket_price: scI128(BigInt(5) * XLM),
    ticket_count: u32(100),
    tickets_sold: u32(12),
    tickets_used: u32(3),
    money_waiting: scI128(BigInt(60) * XLM),
    most_per_wallet: u32(4),
    ...overrides,
  });
}

/** One ticket as the contract gives it. */
function ticketAnswer(number, holder = BUYER, used = false, overrides = {}) {
  return struct({ number: u32(number), holder: scAddress(holder), used: scBool(used), ...overrides });
}

/** Answers each read-only call by its name, and records what was asked. */
function answerReads(network, answers) {
  const asked = [];
  network.rpc('simulateTransaction', (params) => {
    const simulated = readBack(params.transaction);
    const call = invocationOf(simulated);
    asked.push({ source: simulated.source, signatures: simulated.signatures.length, ...call });
    const answer = answers[call.name];
    assert.ok(answer !== undefined, `no answer written for ${call.name}`);
    return answer instanceof xdr.ScVal ? simulationSuccess(answer) : answer;
  });
  return asked;
}

/* ------------------------------------------------------------------------ */
/* The event card                                                           */
/* ------------------------------------------------------------------------ */

test('the event card is one read-only call of event_info, in the page’s own names', async () => {
  await withNetwork(async (network) => {
    const asked = answerReads(network, { event_info: eventAnswer() });
    assert.deepEqual(await readEvent(CONTRACT_ID, ENDPOINTS), {
      ok: true,
      event: {
        name: 'Violet Night Live',
        owner: OWNER,
        moneyContract: MONEY,
        price: BigInt(50_000_000),
        ticketCount: 100,
        sold: 12,
        used: 3,
        left: 88,
        moneyWaiting: BigInt(600_000_000),
        mostPerWallet: 4,
      },
    });
    assert.equal(asked.length, 1);
    assert.equal(asked[0].contract, CONTRACT_ID);
    assert.equal(asked[0].name, 'event_info');
    assert.deepEqual(asked[0].args, []);
    assert.equal(asked[0].source, READ_ONLY_SOURCE, 'a reading is never sent from a person’s wallet');
    assert.equal(asked[0].signatures, 0);
    assert.equal(network.requests.length, 1);
  });
});

test('every part of the event’s answer is checked, each limit exactly on it and one past it', async () => {
  const accepted = [
    [{ event_name: text('A') }, 'name', 'A'],
    [{ event_name: text('n'.repeat(40)) }, 'name', 'n'.repeat(40)],
    [{ event_name: text('Bahar Şenliği') }, 'name', 'Bahar Şenliği'],
    // An owner that is a contract is a shape the network can give; no wallet ever equals it.
    [{ owner: scAddress(CONTRACT_ID) }, 'owner', CONTRACT_ID],
    [{ ticket_price: scI128(1) }, 'price', BigInt(1)],
    [{ ticket_count: u32(1), tickets_sold: u32(0), tickets_used: u32(0) }, 'ticketCount', 1],
    [{ ticket_count: u32(12) }, 'left', 0],
    [{ ticket_count: u32(13) }, 'left', 1],
    [{ tickets_sold: u32(3) }, 'sold', 3],
    [{ tickets_sold: u32(0), tickets_used: u32(0) }, 'used', 0],
    [{ tickets_used: u32(12) }, 'used', 12],
    [{ money_waiting: scI128(0) }, 'moneyWaiting', BigInt(0)],
    [{ most_per_wallet: u32(1) }, 'mostPerWallet', 1],
  ];
  for (const [override, field, value] of accepted) {
    await withNetwork(async (network) => {
      answerReads(network, { event_info: eventAnswer(override) });
      const reading = await readEvent(CONTRACT_ID, ENDPOINTS);
      assert.equal(reading.ok, true, JSON.stringify(Object.keys(override)));
      assert.equal(reading.event[field], value, field);
    });
  }
  const refused = [
    eventAnswer({ event_name: text('') }),
    eventAnswer({ event_name: text('n'.repeat(41)) }),
    eventAnswer({ event_name: u32(7) }),
    eventAnswer({ owner: text('the owner') }),
    eventAnswer({ money_contract: scAddress(BUYER) }),
    eventAnswer({ ticket_price: scI128(0) }),
    eventAnswer({ ticket_price: scI128(-1) }),
    // A 32-bit number comes back as a number, not a `bigint`: not the price this page expects.
    eventAnswer({ ticket_price: u32(5) }),
    // An event of no tickets, with none sold: only the count itself is wrong.
    eventAnswer({ ticket_count: u32(0), tickets_sold: u32(0), tickets_used: u32(0) }),
    // Fewer tickets than were sold.
    eventAnswer({ ticket_count: u32(11) }),
    eventAnswer({ tickets_sold: u32(101) }),
    eventAnswer({ tickets_sold: scI128(12) }),
    eventAnswer({ tickets_used: u32(13) }),
    eventAnswer({ money_waiting: scI128(-1) }),
    eventAnswer({ money_waiting: u32(60) }),
    eventAnswer({ most_per_wallet: u32(0) }),
    // Not a struct at all.
    list([text('Violet Night Live')]),
    xdr.ScVal.scvVoid(),
    // A struct with one field missing.
    struct({ event_name: text('Violet Night Live'), owner: scAddress(OWNER) }),
  ];
  for (const answer of refused) {
    await withNetwork(async (network) => {
      answerReads(network, { event_info: answer });
      assert.deepEqual(await readEvent(CONTRACT_ID, ENDPOINTS), { ok: false, reason: 'unexpected-answer' });
    });
  }
});

test('a contract that no longer answers is named as such, and so is a network that cannot be reached', async () => {
  await withNetwork(async (network) => {
    // The test network was cleared: nothing is at the address any more.
    network.rpc('simulateTransaction', () => simulationError('Error(Storage, MissingValue)'));
    assert.deepEqual(await readEvent(CONTRACT_ID, ENDPOINTS), { ok: false, reason: 'contract-not-found' });
  });
  await withNetwork(async (network) => {
    network.rpc('simulateTransaction', () => Promise.reject(new TypeError('fetch failed')));
    assert.deepEqual(await readEvent(CONTRACT_ID, ENDPOINTS), { ok: false, reason: 'unreachable' });
  });
  await withNetwork(async (network) => {
    // Another contract is at the address: it has no call by this name.
    network.rpc('simulateTransaction', () => simulationError('Error(WasmVm, MissingValue)'));
    assert.deepEqual(await readEvent(CONTRACT_ID, ENDPOINTS), { ok: false, reason: 'no-such-call' });
  });
  await withNetwork(async (network) => {
    assert.deepEqual(await readEvent(BUYER, ENDPOINTS), { ok: false, reason: 'not-a-contract-address' });
    assert.equal(network.requests.length, 0);
  });
});

/* ------------------------------------------------------------------------ */
/* A wallet's tickets, and one ticket at the door                           */
/* ------------------------------------------------------------------------ */

test('a wallet’s tickets are one call of tickets_of, given back smallest number first', async () => {
  await withNetwork(async (network) => {
    // The contract keeps a wallet's list in its own order.
    const asked = answerReads(network, { tickets_of: list([ticketAnswer(9), ticketAnswer(2, BUYER, true), ticketAnswer(40)]) });
    assert.deepEqual(await readTicketsOf(CONTRACT_ID, BUYER, ENDPOINTS), {
      ok: true,
      tickets: [
        { number: 2, holder: BUYER, used: true },
        { number: 9, holder: BUYER, used: false },
        { number: 40, holder: BUYER, used: false },
      ],
    });
    assert.equal(asked.length, 1);
    assert.equal(asked[0].source, READ_ONLY_SOURCE);
    assert.deepEqual(xdrOf(asked[0].args), xdrOf([scAddress(BUYER)]));
  });
  await withNetwork(async (network) => {
    answerReads(network, { tickets_of: list([]) });
    assert.deepEqual(await readTicketsOf(CONTRACT_ID, BUYER, ENDPOINTS), { ok: true, tickets: [] });
  });
});

test('a list of tickets that is not this wallet’s own is an unexpected answer', async () => {
  const refused = [
    // Someone else's ticket in the list.
    list([ticketAnswer(1), ticketAnswer(2, OTHER)]),
    // The same number twice.
    list([ticketAnswer(3), ticketAnswer(3)]),
    // Numbers start at 1.
    list([ticketAnswer(0)]),
    list([ticketAnswer(1, BUYER, false, { used: u32(1) })]),
    list([ticketAnswer(1, BUYER, false, { number: scI128(1) })]),
    list([u32(1)]),
    ticketAnswer(1),
    xdr.ScVal.scvVoid(),
  ];
  for (const answer of refused) {
    await withNetwork(async (network) => {
      answerReads(network, { tickets_of: answer });
      assert.deepEqual(await readTicketsOf(CONTRACT_ID, BUYER, ENDPOINTS), { ok: false, reason: 'unexpected-answer' });
    });
  }
  await withNetwork(async (network) => {
    for (const wallet of [CONTRACT_ID, BUYER.toLowerCase(), '', `${BUYER.slice(0, -1)}A`]) {
      assert.deepEqual(await readTicketsOf(CONTRACT_ID, wallet, ENDPOINTS), { ok: false, reason: 'invalid-address' });
    }
    assert.equal(network.requests.length, 0, 'a wallet that is not one is refused before the network is asked');
  });
});

test('the door reads one ticket by its number: its holder and whether it is used', async () => {
  await withNetwork(async (network) => {
    const asked = answerReads(network, { ticket: ticketAnswer(7, BUYER, true) });
    assert.deepEqual(await readTicket(CONTRACT_ID, 7, ENDPOINTS), { ok: true, ticket: { number: 7, holder: BUYER, used: true } });
    assert.equal(asked.length, 1);
    assert.equal(asked[0].source, READ_ONLY_SOURCE);
    assert.deepEqual(xdrOf(asked[0].args), xdrOf([u32(7)]));
  });
  await withNetwork(async (network) => {
    // No ticket has this number: OpenZeppelin's own refusal, with its number.
    answerReads(network, { ticket: simulationError('Error(Contract, #200)') });
    assert.deepEqual(await readTicket(CONTRACT_ID, 501, ENDPOINTS), { ok: false, reason: 'call-refused', code: 200 });
  });
  for (const answer of [ticketAnswer(8), ticketAnswer(7, BUYER, false, { holder: text('someone') }), u32(7)]) {
    await withNetwork(async (network) => {
      // Another ticket than the one asked for, or no ticket at all.
      answerReads(network, { ticket: answer });
      assert.deepEqual(await readTicket(CONTRACT_ID, 7, ENDPOINTS), { ok: false, reason: 'unexpected-answer' });
    });
  }
  await withNetwork(async (network) => {
    // The largest number the contract can hold is asked; one past it, a fraction and a text are not.
    answerReads(network, { ticket: ticketAnswer(4_294_967_295) });
    assert.equal((await readTicket(CONTRACT_ID, 4_294_967_295, ENDPOINTS)).ok, true);
    for (const number of [4_294_967_296, -1, 1.5, Number.NaN, '7']) {
      assert.deepEqual(await readTicket(CONTRACT_ID, number, ENDPOINTS), { ok: false, reason: 'invalid-value' });
    }
    assert.equal(network.requests.length, 1, 'a number that is not one is refused before the network is asked');
  });
});

/* ------------------------------------------------------------------------ */
/* Preparing a change                                                       */
/* ------------------------------------------------------------------------ */

/** Answers the wallet's lookup and the trial run, recording what was tried. */
function answerPrepare(network, { wallet = WALLET, signatureEntries, simulate } = {}) {
  const simulated = [];
  network.rpc('getLedgerEntries', () => ledgerEntriesForAccount(wallet));
  network.rpc('simulateTransaction', (params) => {
    const transaction = readBack(params.transaction);
    simulated.push(transaction);
    if (simulate !== undefined) return simulate();
    const { name, args } = invocationOf(transaction);
    const entries = signatureEntries === undefined ? [sourceAccountSignatureEntry(CONTRACT_ID, name, args)] : signatureEntries(name, args);
    return simulationSuccess(xdr.ScVal.scvVoid(), { authEntries: entries });
  });
  return simulated;
}

/** The four changes, each with the wallet that signs it, its call's name and the values it carries. */
const CHANGES = [
  ['buy', FRIEND, () => prepareBuy(CONTRACT_ID, BUYER, ENDPOINTS), 'buy', [scAddress(BUYER)]],
  ['give', FRIEND, () => prepareGive(CONTRACT_ID, BUYER, OTHER, 12, ENDPOINTS), 'transfer', [scAddress(BUYER), scAddress(OTHER), u32(12)]],
  ['door', WALLET, () => prepareMarkUsed(CONTRACT_ID, OWNER, 12, ENDPOINTS), 'mark_used', [u32(12)]],
  ['take', WALLET, () => prepareTakeMoney(CONTRACT_ID, OWNER, ENDPOINTS), 'take_money', []],
];

test('each change is one call with its own values, prepared for the wallet that signs it', async () => {
  for (const [label, wallet, prepare, name, values] of CHANGES) {
    await withNetwork(async (network) => {
      const simulated = answerPrepare(network, { wallet });
      const prepared = await prepare();
      assert.equal(prepared.ok, true, `${label}: ${JSON.stringify(prepared)}`);
      assert.equal(simulated.length, 1, label);
      const change = readBack(prepared.xdr);
      assert.equal(change.source, wallet.publicKey(), `${label}: the wallet signs and pays the small fee`);
      assert.equal(change.signatures.length, 0, `${label}: nothing is signed here`);
      const call = invocationOf(change);
      assert.equal(call.contract, CONTRACT_ID, label);
      assert.equal(call.name, name, label);
      assert.deepEqual(xdrOf(call.args), xdrOf(values), label);
      assert.ok(!network.requests.some((request) => request.json.method === 'sendTransaction'), `${label}: nothing was sent`);
    });
  }
});

test('a give goes only to a wallet, and a ticket number is a whole number, checked before the network is asked', async () => {
  await withNetwork(async (network) => {
    for (const to of [CONTRACT_ID, '', OTHER.toLowerCase(), `${OTHER.slice(0, -1)}A`]) {
      assert.deepEqual(await prepareGive(CONTRACT_ID, BUYER, to, 12, ENDPOINTS), { ok: false, reason: 'invalid-address' });
    }
    for (const number of [-1, 1.5, 4_294_967_296]) {
      assert.deepEqual(await prepareGive(CONTRACT_ID, BUYER, OTHER, number, ENDPOINTS), { ok: false, reason: 'invalid-value' });
      assert.deepEqual(await prepareMarkUsed(CONTRACT_ID, OWNER, number, ENDPOINTS), { ok: false, reason: 'invalid-value' });
    }
    assert.equal(network.requests.length, 0);
  });
});

test('the contract’s refusals come back with their number, before anything is signed', async () => {
  // 905 to 910 are the contract's own; 200 and 201 are OpenZeppelin's; 10 is the test money's.
  for (const code of [905, 906, 907, 908, 909, 910, 200, 201, 10]) {
    for (const [label, wallet, prepare] of CHANGES) {
      await withNetwork(async (network) => {
        answerPrepare(network, { wallet, simulate: () => simulationError(`Error(Contract, #${code})`) });
        assert.deepEqual(await prepare(), { ok: false, reason: 'call-refused', code }, `${label} ${code}`);
        assert.ok(!network.requests.some((request) => request.json.method === 'sendTransaction'), 'nothing was sent');
      });
    }
  }
});

test('a change on records that need restoring is contract-archived, and a wallet the network never saw is not-funded', async () => {
  const restore = { restorePreamble: { minResourceFee: '1000', transactionData: sorobanData('1000').toXDR('base64') } };
  for (const [label, wallet, prepare] of CHANGES) {
    await withNetwork(async (network) => {
      answerPrepare(network, { wallet, simulate: () => ({ ...simulationSuccess(xdr.ScVal.scvVoid()), ...restore }) });
      assert.deepEqual(await prepare(), { ok: false, reason: 'contract-archived' }, label);
    });
    await withNetwork(async (network) => {
      network.rpc('getLedgerEntries', () => ({ entries: [], latestLedger: 1_234_567 }));
      assert.deepEqual(await prepare(), { ok: false, reason: 'not-funded' }, label);
    });
  }
});

/** An entry asking `signer` itself to sign `name`, as the network gives one when another wallet must sign. */
function addressSignatureEntry(signer, name, args) {
  return new xdr.SorobanAuthorizationEntry({
    credentials: xdr.SorobanCredentials.sorobanCredentialsAddress(
      new xdr.SorobanAddressCredentials({
        address: new Address(signer).toScAddress(),
        nonce: new xdr.Int64(7),
        signatureExpirationLedger: 0,
        signature: xdr.ScVal.scvVoid(),
      }),
    ),
    rootInvocation: sourceAccountSignatureEntry(CONTRACT_ID, name, args).rootInvocation(),
  });
}

test('the door from a wallet that is not the owner’s is needs-another-signature, and the wallet is never asked', async () => {
  // The contract asks the owner to sign at the door: from a buyer's wallet, that is another wallet's signature.
  const ownerMustSign = (name, args) => [addressSignatureEntry(OWNER, name, args)];
  for (const [label, change] of [
    ['door', (onStage) => markTicketUsed(CONTRACT_ID, BUYER, 12, onStage, ENDPOINTS)],
    ['take', (onStage) => takeMoney(CONTRACT_ID, BUYER, onStage, ENDPOINTS)],
  ]) {
    await withNetwork(async (network) => {
      answerPrepare(network, { wallet: FRIEND, signatureEntries: ownerMustSign });
      const stages = [];
      assert.deepEqual(await change((stage) => stages.push(stage)), { ok: false, reason: 'needs-another-signature', hash: null }, label);
      assert.deepEqual(stages, ['preparing'], `${label}: the wallet was never asked to approve`);
      assert.deepEqual(network.requests.map((request) => request.json.method), ['getLedgerEntries', 'simulateTransaction']);
    });
  }
});

/* ------------------------------------------------------------------------ */
/* Signing and sending                                                      */
/* ------------------------------------------------------------------------ */

test('a prepared change waits for the wallet, and without one nothing is sent', async () => {
  // These checks run in Node, where no wallet can be: the wallet step answers that, and nothing goes out.
  for (const [label, wallet, change] of [
    ['buy', FRIEND, (onStage) => buyTicket(CONTRACT_ID, BUYER, onStage, ENDPOINTS)],
    ['give', FRIEND, (onStage) => giveTicket(CONTRACT_ID, BUYER, OTHER, 12, onStage, ENDPOINTS)],
    ['door', WALLET, (onStage) => markTicketUsed(CONTRACT_ID, OWNER, 12, onStage, ENDPOINTS)],
    ['take', WALLET, (onStage) => takeMoney(CONTRACT_ID, OWNER, onStage, ENDPOINTS)],
  ]) {
    await withNetwork(async (network) => {
      answerPrepare(network, { wallet });
      const stages = [];
      assert.deepEqual(await change((stage) => stages.push(stage)), { ok: false, reason: 'wallet-missing', hash: null }, label);
      assert.deepEqual(stages, ['preparing', 'approving'], label);
      assert.ok(!network.requests.some((request) => request.json.method === 'sendTransaction'), `${label}: nothing was sent`);
    });
  }
  await withNetwork(async (network) => {
    // A refusal found while preparing ends the change there: no stage after it.
    answerPrepare(network, { wallet: FRIEND, simulate: () => simulationError('Error(Contract, #905)') });
    const stages = [];
    assert.deepEqual(await buyTicket(CONTRACT_ID, BUYER, (stage) => stages.push(stage), ENDPOINTS), {
      ok: false,
      reason: 'call-refused',
      code: 905,
      hash: null,
    });
    assert.deepEqual(stages, ['preparing']);
  });
});

/** A buy prepared against the stand-in and signed by the buyer's wallet, for the test network. */
async function signedBuy() {
  const setup = installFakeNetwork();
  try {
    answerPrepare(setup, { wallet: FRIEND });
    const prepared = await prepareBuy(CONTRACT_ID, BUYER, ENDPOINTS);
    assert.equal(prepared.ok, true);
    return { signedXdr: signAs(FRIEND, prepared.xdr), hash: readBack(prepared.xdr).hash().toString('hex') };
  } finally {
    setup.restore();
  }
}

test('a signed change is sent once and confirmed, and keeps its reference only where it is or may be on the network', async () => {
  const { signedXdr, hash } = await signedBuy();
  await withNetwork(async (network) => {
    network.rpc('sendTransaction', (params) => {
      assert.equal(params.transaction, signedXdr);
      return sendAnswer('PENDING', hash);
    });
    const answers = ['NOT_FOUND', 'SUCCESS'];
    network.rpc('getTransaction', () => transactionAnswer(answers.shift(), hash));
    assert.deepEqual(await sendSignedTicketCall(signedXdr, ENDPOINTS), { ok: true, hash });
    assert.equal(network.requests.filter((request) => request.json.method === 'sendTransaction').length, 1);
  });
  await withNetwork(async (network) => {
    // Refused on the network with the contract's number (the last ticket went while the wallet was signing).
    network.rpc('sendTransaction', () => sendAnswer('PENDING', hash));
    network.rpc('getTransaction', () =>
      transactionAnswer('FAILED', hash, { diagnosticEventsXdr: [diagnosticContractError(905).toXDR('base64')] }),
    );
    assert.deepEqual(await sendSignedTicketCall(signedXdr, ENDPOINTS), { ok: false, reason: 'call-refused', code: 905, hash });
  });
  await withNetwork(async (network) => {
    // Never confirmed within the wait: it may still go through, so it keeps its reference.
    network.rpc('sendTransaction', () => sendAnswer('PENDING', hash));
    network.rpc('getTransaction', () => transactionAnswer('NOT_FOUND', hash));
    assert.deepEqual(await sendSignedTicketCall(signedXdr, ENDPOINTS), { ok: false, reason: 'still-pending', hash });
  });
  await withNetwork(async (network) => {
    // The network did not take it: nothing to see on the explorer.
    network.rpc('sendTransaction', () => sendAnswer('TRY_AGAIN_LATER', hash));
    assert.deepEqual(await sendSignedTicketCall(signedXdr, ENDPOINTS), { ok: false, reason: 'busy', hash: null });
  });
  await withNetwork(async (network) => {
    assert.deepEqual(await sendSignedTicketCall('', ENDPOINTS), { ok: false, reason: 'not-a-transaction', hash: null });
    assert.equal(network.requests.length, 0);
  });
});

test('a buy that lost a race for its number fails on the network as call-refused with no number', async () => {
  // Two wallets prepared a buy of the same next number; the other one landed first, so this one stopped on the network.
  const { signedXdr, hash } = await signedBuy();
  await withNetwork(async (network) => {
    network.rpc('sendTransaction', () => sendAnswer('PENDING', hash));
    network.rpc('getTransaction', () => transactionAnswer('FAILED', hash, { resultXdr: transactionResult('txFailed').toXDR('base64') }));
    const lost = await sendSignedTicketCall(signedXdr, ENDPOINTS);
    assert.deepEqual(lost, { ok: false, reason: 'call-refused', hash });
    assert.equal('code' in lost, false, 'no number: the contract itself refused nothing');
  });
});
