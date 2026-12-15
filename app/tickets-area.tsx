'use client';

/**
 * The working part of the page: the event, the wallet, the wallet's tickets
 * and, for the organizer's wallet, the door and the collected test XLM.
 *
 *  - {@link TicketsArea} keeps the page's desk (`tickets-desk.ts`), which
 *    decides what is read from the contract and when, and tells it two
 *    things: that the page opened, and where the wallet stands (the kit's
 *    wallet card, `wallet-card.tsx`, is the page's one wallet flow).
 *  - {@link TicketsAreaView} draws one state of the desk, and only draws: so
 *    `tests/tickets-page.test.mjs` can draw every state.
 *
 * Every state is ordinary and has its words: not published yet (an example and
 * what to fill in, with no network), reading, the test network was cleared, a
 * reading that failed (with "Try again"), and the event itself. The decisions
 * are in `tickets-view.ts`.
 *
 * The order on the page is the order here: the event's poster, the wallet,
 * the tickets (for the organizer, the door before them), "How it works" (the
 * server page hands it in as `children`) and, until the contract is
 * published, what to fill in. On a wide screen the wallet stands beside the
 * tickets (`.tix-layout` in `globals.css`).
 */

import { RefreshCw } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';

import { Button } from '@/components/ui/button';

import { t } from '../lib/i18n/index.js';
import type { Locale } from '../lib/i18n/index.js';
import type { StellarProblem } from '../lib/stellar/network.ts';
import { buyTicket, readEvent, readTicketsOf } from '../lib/stellar/tickets.ts';
import type { EventInfo } from '../lib/stellar/tickets.ts';

import { problemWords } from './stellar-problems.ts';
import { changeThenRead, deskStart, openDesk } from './tickets-desk.ts';
import type { DeskState } from './tickets-desk.ts';
import { MyTickets } from './tickets-mine.tsx';
import { OrganizerParts } from './tickets-owner.tsx';
import { EventPoster, PosterReading, PublishGuide, TicketStub } from './tickets-parts.tsx';
import { EXAMPLE_TICKETS, buyRestWords, buyView, exampleFigures, isOrganizer, newTicketNumber, refusalWords } from './tickets-view.ts';
import type { MineState, ReadAgain } from './tickets-view.ts';
import { OutcomeLine, WalletCard, WaitButton, useWait } from './wallet-card.tsx';
import type { Outcome } from './wallet-card.tsx';
import type { WalletSeen } from './wallet-seen.ts';

export function TicketsArea(props: {
  /** The published contract's address, from its record on the server; `null` until it is published. */
  readonly contractId: string | null;
  /** The test money's address, from the kit's own constant on the server: shown for copying before publishing. */
  readonly testMoneyContract: string;
  readonly locale: Locale;
  /** "How it works", drawn by the server page: placed under the tickets. */
  readonly children?: ReactNode;
}) {
  const { contractId } = props;
  const [state, setState] = useState(() => deskStart(contractId));
  const [desk] = useState(() => openDesk(contractId, { readEvent, readTicketsOf }, setState));
  const [busy, setBusy] = useState(false);

  // The one reading as the page loads. React's strict mode, on while an app is being made, runs this twice:
  // the desk asks once.
  useEffect(() => {
    desk.pageOpened();
  }, [desk]);

  return (
    <TicketsAreaView
      busy={busy}
      contractId={contractId}
      locale={props.locale}
      onBusy={setBusy}
      onChanged={desk.readAgain}
      onTryEventAgain={desk.tryEventAgain}
      onTryMineAgain={desk.tryMineAgain}
      onWallet={desk.walletSeen}
      state={state}
      testMoneyContract={props.testMoneyContract}
    >
      {props.children}
    </TicketsAreaView>
  );
}

/** One state of the page, drawn. One change at a time: `busy` rests every other button while a change is underway. */
export function TicketsAreaView(props: {
  readonly locale: Locale;
  readonly contractId: string | null;
  readonly testMoneyContract: string;
  readonly state: DeskState;
  readonly busy: boolean;
  readonly onBusy: (busy: boolean) => void;
  readonly onWallet: (wallet: WalletSeen) => void;
  readonly onChanged: ReadAgain;
  readonly onTryEventAgain: () => void;
  readonly onTryMineAgain: () => void;
  /** "How it works": placed under the tickets, above what to fill in. */
  readonly children?: ReactNode;
}) {
  const { locale, contractId, busy } = props;
  const { event, wallet, mine } = props.state;
  const published = event.kind === 'read' && contractId !== null ? { event: event.event, contractId } : null;

  return (
    <div className="tix-layout">
      <div className="tix-event">
        {event.kind === 'not-published' ? <ExampleEvent locale={locale} /> : null}
        {event.kind === 'reading' ? <PosterReading locale={locale} /> : null}
        {event.kind === 'cleared' ? <EventCleared locale={locale} /> : null}
        {event.kind === 'problem' ? <EventProblem locale={locale} onTryAgain={props.onTryEventAgain} reason={event.reason} /> : null}
        {published === null ? null : (
          <>
            <EventPoster figures={published.event} locale={locale}>
              <BuyPart
                busy={busy}
                contractId={published.contractId}
                event={published.event}
                locale={locale}
                mine={mine}
                onBusy={props.onBusy}
                onChanged={props.onChanged}
                wallet={wallet}
              />
            </EventPoster>
            <ReadAgainLine busy={busy} locale={locale} onChanged={props.onChanged} />
          </>
        )}
      </div>

      <aside className="tix-side">
        <WalletCard locale={locale} onWallet={props.onWallet} readAgain={props.state.balanceTurn} />
      </aside>

      <div className="tix-rest">
        {event.kind === 'not-published' ? <ExampleTickets locale={locale} /> : null}
        {published === null ? null : (
          <>
            {/* The organizer works at the door, so the door comes first. No other wallet sees it. */}
            {wallet.kind === 'connected' && isOrganizer(wallet, published.event) ? (
              <OrganizerParts
                busy={busy}
                contractId={published.contractId}
                event={published.event}
                locale={locale}
                onBusy={props.onBusy}
                onChanged={props.onChanged}
                owner={wallet.address}
              />
            ) : null}
            <MyTickets
              busy={busy}
              contractId={published.contractId}
              locale={locale}
              mine={mine}
              onBusy={props.onBusy}
              onChanged={props.onChanged}
              onTryAgain={props.onTryMineAgain}
              wallet={wallet}
            />
          </>
        )}
      </div>

      {props.children}

      {event.kind === 'not-published' ? <PublishGuide locale={locale} testMoneyContract={props.testMoneyContract} wallet={wallet} /> : null}
    </div>
  );
}

/**
 * "Read the event again": the page reads only as it opens and after the
 * wallet's own changes, so this press shows what other wallets did since (a
 * ticket sold, a ticket given to this wallet). Never on a timer.
 */
function ReadAgainLine(props: { readonly locale: Locale; readonly busy: boolean; readonly onChanged: ReadAgain }) {
  const [reading, setReading] = useState(false);

  const read = async () => {
    setReading(true);
    try {
      await props.onChanged();
    } finally {
      setReading(false);
    }
  };

  return (
    <div className="tix-under-poster">
      <Button disabled={props.busy || reading} onClick={() => void read()} size="sm" variant="outline">
        <RefreshCw aria-hidden="true" data-icon="inline-start" />
        {t(reading ? 'tickets.eventReading' : 'tickets.readAgain', props.locale)}
      </Button>
    </div>
  );
}

/** Before anything is published: an example event, marked as one, with a buy button that rests and says why. */
export function ExampleEvent({ locale }: { readonly locale: Locale }) {
  return (
    <>
      <EventPoster example figures={exampleFigures(locale)} locale={locale}>
        <div className="tix-buy">
          <Button className="tix-buy-button" disabled size="lg">
            {t('tickets.buyAction', locale)}
          </Button>
          <p className="tix-quiet">
            {t('tickets.buyNotPublished', locale)}{' '}
            <a className="tix-link" href="#before-publishing">
              {t('tickets.toPublishGuide', locale)}
            </a>
          </p>
        </div>
      </EventPoster>
      <p className="tix-quiet tix-under-poster">{t('tickets.exampleNote', locale)}</p>
    </>
  );
}

/** Before anything is published: two example tickets, one valid and one used. */
export function ExampleTickets({ locale }: { readonly locale: Locale }) {
  return (
    <section aria-labelledby="example-tickets">
      <h2 className="tix-heading font-heading" id="example-tickets">
        {t('tickets.mineTitle', locale)}
      </h2>
      <div className="tix-stack">
        <p className="tix-quiet">{t('tickets.exampleTicketsNote', locale)}</p>
        <ul className="tix-tickets">
          {EXAMPLE_TICKETS.map((ticket) => (
            <TicketStub key={ticket.number} locale={locale} number={ticket.number} used={ticket.used}>
              <p className="tix-quiet">{ticket.used ? t('tickets.usedNote', locale) : t('tickets.validNote', locale)}</p>
            </TicketStub>
          ))}
        </ul>
      </div>
    </section>
  );
}

/** The contract no longer answers: the test network was cleared, and publishing again starts a new event. */
export function EventCleared({ locale }: { readonly locale: Locale }) {
  return (
    <section className="tix-board">
      <h2 className="tix-board-title font-heading">{t('tickets.clearedTitle', locale)}</h2>
      <p className="tix-board-words">{t('tickets.cleared', locale)}</p>
    </section>
  );
}

/** The event could not be read: why, in the kit's words, and a way to try again. */
export function EventProblem(props: { readonly reason: StellarProblem; readonly locale: Locale; readonly onTryAgain: () => void }) {
  return (
    <section className="tix-board">
      <h2 className="tix-board-title font-heading">{t('tickets.eventProblemTitle', props.locale)}</h2>
      <p className="tix-board-words">{problemWords(props.reason, props.locale)}</p>
      <div>
        <Button onClick={props.onTryAgain} variant="outline">
          {t('wallet.tryAgain', props.locale)}
        </Button>
      </div>
    </section>
  );
}

/**
 * "Buy a ticket": the price moves from the wallet to the contract and the next
 * numbered ticket is the wallet's. It rests, with its reason in words, while
 * the wallet cannot buy; inside Tellop's preview it is the kit's hint instead
 * of a button. After a buy the page reads again, and the new ticket's number
 * is the one the wallet's list did not have before.
 */
export function BuyPart(props: {
  readonly locale: Locale;
  readonly contractId: string;
  readonly wallet: WalletSeen;
  readonly event: EventInfo;
  readonly mine: MineState;
  readonly busy: boolean;
  readonly onBusy: (busy: boolean) => void;
  readonly onChanged: ReadAgain;
}) {
  const { locale, event, mine } = props;
  const { wait, run } = useWait();
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const view = buyView(props.wallet, event, mine);

  const buy = async () => {
    if (view.kind !== 'ready' || props.busy) return;
    setOutcome(null);
    const before = mine.kind === 'read' ? mine.tickets : null;
    const { change, tickets: after } = await run((onStage) => changeThenRead(() => buyTicket(props.contractId, view.buyer, onStage), props.onChanged), props.onBusy);
    if (!change.ok) {
      setOutcome({ ok: false, reason: change.reason, hash: change.hash, words: refusalWords('buy', change, locale) });
      return;
    }
    const number = newTicketNumber(before, after);
    const words = number === null ? t('tickets.boughtNoNumber', locale) : t('tickets.bought', locale, { number: String(number) });
    setOutcome({ ok: true, hash: change.hash, words });
  };

  if (view.kind === 'resting' && view.why === 'preview') return <p className="m-0">{buyRestWords('preview', event, locale)}</p>;

  return (
    <div className="tix-buy">
      <WaitButton
        busy={props.busy || view.kind !== 'ready'}
        className="tix-buy-button"
        locale={locale}
        onClick={() => void buy()}
        size="lg"
        wait={wait}
      >
        {t('tickets.buyAction', locale)}
      </WaitButton>
      {view.kind === 'resting' ? <p className="tix-quiet">{buyRestWords(view.why, event, locale)}</p> : null}
      <OutcomeLine locale={locale} outcome={outcome} />
    </div>
  );
}
