'use client';

/**
 * The organizer's own parts, drawn only for the wallet the event was
 * published with: the door, and the collected test XLM.
 *
 * At the door the organizer types a ticket's number, sees who holds it and
 * whether it is used, and marks a valid one as used: once only, with no way
 * back. The collected test XLM waits in the contract until the organizer
 * takes it. Both are signed by the organizer's wallet alone; the contract
 * refuses every other wallet, whatever a page draws.
 */

import { useId, useState } from 'react';
import type { FormEvent } from 'react';

import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Field, FieldError, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';

import { t } from '../lib/i18n/index.js';
import type { Locale } from '../lib/i18n/index.js';
import { markTicketUsed, readTicket, takeMoney } from '../lib/stellar/tickets.ts';
import type { EventInfo, Ticket } from '../lib/stellar/tickets.ts';

import { NoticeLine } from './notice-line.tsx';
import { changeThenRead } from './tickets-desk.ts';
import { TicketStub } from './tickets-parts.tsx';
import { moneyWords, readTicketNumber, refusalWords, typedNumberWords } from './tickets-view.ts';
import type { ReadAgain } from './tickets-view.ts';
import { OutcomeLine, WaitButton, useWait } from './wallet-card.tsx';
import type { Outcome } from './wallet-card.tsx';

type OrganizerProps = {
  readonly locale: Locale;
  readonly contractId: string;
  /** The organizer's wallet: the connected one. */
  readonly owner: string;
  readonly event: EventInfo;
  readonly busy: boolean;
  readonly onBusy: (busy: boolean) => void;
  readonly onChanged: ReadAgain;
};

export function OrganizerParts(props: OrganizerProps) {
  const { locale } = props;
  return (
    <section aria-labelledby="organizer-parts">
      <h2 className="tix-heading font-heading" id="organizer-parts">
        {t('tickets.organizerTitle', locale)}
      </h2>
      <div className="tix-stack">
        <p className="tix-quiet">{t('tickets.organizerNote', locale)}</p>
        <div className="tix-organizer">
          <Door {...props} />
          <Collected {...props} />
        </div>
      </div>
    </section>
  );
}

/** What the door shows of the number that was typed. */
export type DoorFound =
  | { readonly kind: 'none' | 'finding' }
  | { readonly kind: 'found'; readonly ticket: Ticket }
  | { readonly kind: 'problem'; readonly words: string };

/** The door: type a ticket's number, see its holder and its state, mark a valid one as used. */
export function Door(props: OrganizerProps & { /** What the door opens with: only a check of the drawing sets it. */ readonly startWith?: DoorFound }) {
  const { locale } = props;
  const ids = useId();
  const [typed, setTyped] = useState('');
  const [typedProblem, setTypedProblem] = useState<string | null>(null);
  const [found, setFound] = useState<DoorFound>(props.startWith ?? { kind: 'none' });
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const { wait, run } = useWait();

  const find = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (found.kind === 'finding' || wait !== null) return;
    setOutcome(null);
    const asked = readTicketNumber(typed);
    setTypedProblem(asked.ok ? null : typedNumberWords(asked.problem, locale));
    if (!asked.ok) {
      setFound({ kind: 'none' });
      return;
    }
    setFound({ kind: 'finding' });
    const reading = await readTicket(props.contractId, asked.number);
    setFound(reading.ok ? { kind: 'found', ticket: reading.ticket } : { kind: 'problem', words: refusalWords('door', reading, locale) });
  };

  const mark = async (ticket: Ticket) => {
    if (props.busy) return;
    setOutcome(null);
    const { change } = await run(
      (onStage) =>
        changeThenRead(
          () => markTicketUsed(props.contractId, props.owner, ticket.number, onStage),
          async () => {
            // The ticket as it is now, and the event's own figures: each read once more.
            const again = await readTicket(props.contractId, ticket.number);
            if (again.ok) setFound({ kind: 'found', ticket: again.ticket });
            return props.onChanged();
          },
        ),
      props.onBusy,
    );
    if (change.ok) setOutcome({ ok: true, hash: change.hash, words: t('tickets.doorMarked', locale, { number: String(ticket.number) }) });
    else setOutcome({ ok: false, reason: change.reason, hash: change.hash, words: refusalWords('door', change, locale) });
  };

  return (
    <Card className="tix-card">
      <CardHeader>
        <CardTitle>
          <h3>{t('tickets.doorTitle', locale)}</h3>
        </CardTitle>
        <CardDescription>{t('tickets.doorIntro', locale)}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <form className="flex flex-col gap-3" noValidate onSubmit={(event) => void find(event)}>
          <Field data-invalid={typedProblem !== null}>
            <FieldLabel htmlFor={`${ids}-number`}>{t('tickets.doorNumber', locale)}</FieldLabel>
            <Input
              aria-invalid={typedProblem !== null}
              autoComplete="off"
              className="max-w-40"
              id={`${ids}-number`}
              inputMode="numeric"
              onChange={(event) => setTyped(event.target.value)}
              value={typed}
            />
            {typedProblem === null ? null : <FieldError>{typedProblem}</FieldError>}
          </Field>
          <div>
            <Button disabled={found.kind === 'finding' || wait !== null} type="submit" variant="outline">
              {t('tickets.doorFind', locale)}
            </Button>
          </div>
        </form>

        {found.kind === 'finding' ? (
          <p className="tix-quiet" role="status">
            {t('tickets.doorFinding', locale)}
          </p>
        ) : null}
        {found.kind === 'problem' ? <NoticeLine kind="refused">{found.words}</NoticeLine> : null}
        {found.kind === 'found' ? (
          <ul className="tix-tickets">
            <TicketStub locale={locale} number={found.ticket.number} used={found.ticket.used}>
              <div className="flex w-full flex-col items-start gap-1">
                <p className="tix-quiet">{t('tickets.doorHolder', locale)}</p>
                <p className="tix-address">{found.ticket.holder}</p>
              </div>
              {found.ticket.used ? (
                <p className="tix-quiet">{t('tickets.doorAlreadyUsed', locale)}</p>
              ) : (
                <div className="flex flex-col items-start gap-2">
                  <WaitButton busy={props.busy} className="tix-door-button" locale={locale} onClick={() => void mark(found.ticket)} wait={wait}>
                    {t('tickets.doorMark', locale)}
                  </WaitButton>
                  <p className="tix-quiet">{t('tickets.doorMarkNote', locale)}</p>
                </div>
              )}
            </TicketStub>
          </ul>
        ) : null}
        <OutcomeLine locale={locale} outcome={outcome} />
      </CardContent>
    </Card>
  );
}

/** The collected test XLM: how much waits in the contract, and "Take the test XLM", which rests while nothing waits. */
export function Collected(props: OrganizerProps) {
  const { locale, event } = props;
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const { wait, run } = useWait();
  const nothingWaits = event.moneyWaiting === BigInt(0);

  const take = async () => {
    if (props.busy || nothingWaits) return;
    setOutcome(null);
    const { change } = await run((onStage) => changeThenRead(() => takeMoney(props.contractId, props.owner, onStage), props.onChanged), props.onBusy);
    if (change.ok) setOutcome({ ok: true, hash: change.hash, words: t('tickets.moneyTaken', locale) });
    else setOutcome({ ok: false, reason: change.reason, hash: change.hash, words: refusalWords('take', change, locale) });
  };

  return (
    <Card className="tix-card">
      <CardHeader>
        <CardTitle>
          <h3>{t('tickets.moneyTitle', locale)}</h3>
        </CardTitle>
        <CardDescription>{t('tickets.moneyIntro', locale)}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col items-start gap-3">
        <p className="tix-money">{moneyWords(event.moneyWaiting, locale)}</p>
        <WaitButton busy={props.busy || nothingWaits} locale={locale} onClick={() => void take()} variant="outline" wait={wait}>
          {t('tickets.moneyTake', locale)}
        </WaitButton>
        {nothingWaits && outcome === null ? <p className="tix-quiet">{t('tickets.moneyNone', locale)}</p> : null}
        <OutcomeLine locale={locale} outcome={outcome} />
      </CardContent>
    </Card>
  );
}
