'use client';

/**
 * "My tickets": the connected wallet's tickets, each drawn as a ticket.
 *
 * A valid ticket offers "Give to a friend": a form for the friend's wallet
 * address, then the address shown back whole before the wallet is asked to
 * sign, because a ticket given to a wrong address cannot be called back. A
 * used ticket offers nothing: it stays as a keepsake. Only the holder's own
 * wallet signs a give.
 */

import { useEffect, useId, useRef, useState } from 'react';
import type { FormEvent } from 'react';

import { Button } from '@/components/ui/button';
import { Field, FieldDescription, FieldError, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';

import { t } from '../lib/i18n/index.js';
import type { Locale } from '../lib/i18n/index.js';
import { giveTicket } from '../lib/stellar/tickets.ts';
import type { Ticket } from '../lib/stellar/tickets.ts';

import { NoticeLine } from './notice-line.tsx';
import { problemWords } from './stellar-problems.ts';
import { changeThenRead } from './tickets-desk.ts';
import { EmptyStub, TicketStub } from './tickets-parts.tsx';
import { focusAfterStep, readFriendAddress, refusalWords, typedFriendWords } from './tickets-view.ts';
import type { MineState, ReadAgain } from './tickets-view.ts';
import { OutcomeLine, WaitButton, shortAddress, useWait } from './wallet-card.tsx';
import type { Outcome } from './wallet-card.tsx';
import type { WalletSeen } from './wallet-seen.ts';

export function MyTickets(props: {
  readonly locale: Locale;
  readonly contractId: string;
  readonly wallet: WalletSeen;
  readonly mine: MineState;
  readonly busy: boolean;
  readonly onBusy: (busy: boolean) => void;
  readonly onChanged: ReadAgain;
  readonly onTryAgain: () => void;
}) {
  const { locale, wallet, mine } = props;
  // A ticket that was given away leaves the list, so the line that says so lives here.
  const [gave, setGave] = useState<Outcome | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);

  // The given ticket, and the button that was pressed on it, are gone: the keyboard's place moves to this part's heading.
  const showGave = (outcome: Outcome | null) => {
    setGave(outcome);
    if (outcome?.ok === true) heading.current?.focus();
  };

  return (
    <section aria-labelledby="my-tickets">
      <h2 className="tix-heading font-heading" id="my-tickets" ref={heading} tabIndex={-1}>
        {t('tickets.mineTitle', locale)}
      </h2>
      <div className="tix-stack">
        {wallet.kind === 'preview' ? <EmptyStub locale={locale}>{problemWords('open-in-browser', locale)}</EmptyStub> : null}
        {wallet.kind !== 'preview' && wallet.kind !== 'connected' ? <EmptyStub locale={locale}>{t('tickets.mineNeedsWallet', locale)}</EmptyStub> : null}
        {wallet.kind === 'connected' && (mine.kind === 'reading' || mine.kind === 'none') ? (
          <p className="tix-quiet" role="status">
            {t('tickets.mineReading', locale)}
          </p>
        ) : null}
        {wallet.kind === 'connected' && mine.kind === 'problem' ? (
          <div className="tix-stack">
            <NoticeLine kind="refused">{problemWords(mine.reason, locale)}</NoticeLine>
            <Button onClick={props.onTryAgain} variant="outline">
              {t('wallet.tryAgain', locale)}
            </Button>
          </div>
        ) : null}
        <OutcomeLine locale={locale} outcome={gave} />
        {wallet.kind === 'connected' && mine.kind === 'read' && mine.tickets.length === 0 ? (
          <EmptyStub locale={locale}>{t('tickets.mineNone', locale)}</EmptyStub>
        ) : null}
        {wallet.kind === 'connected' && mine.kind === 'read' && mine.tickets.length > 0 ? (
          <ul className="tix-tickets">
            {mine.tickets.map((ticket) => (
              <OwnTicket
                busy={props.busy}
                contractId={props.contractId}
                holder={wallet.address}
                key={ticket.number}
                locale={locale}
                onBusy={props.onBusy}
                onChanged={props.onChanged}
                onGave={showGave}
                ticket={ticket}
              />
            ))}
          </ul>
        ) : null}
      </div>
    </section>
  );
}

/** Where the give form of one ticket stands: closed, typing the friend's address, or asking "this wallet?". */
type GiveStep = { readonly kind: 'closed' | 'typing' } | { readonly kind: 'confirming'; readonly to: string };

/** One ticket of the wallet's own, with "Give to a friend" while it is valid. */
export function OwnTicket(props: {
  readonly locale: Locale;
  readonly contractId: string;
  readonly holder: string;
  readonly ticket: Ticket;
  readonly busy: boolean;
  readonly onBusy: (busy: boolean) => void;
  readonly onChanged: ReadAgain;
  readonly onGave: (outcome: Outcome | null) => void;
  /** The step the form opens at: only a check of the drawing sets it. */
  readonly startAt?: GiveStep;
}) {
  const { locale, ticket } = props;
  const ids = useId();
  const [step, setStep] = useState<GiveStep>(props.startAt ?? { kind: 'closed' });
  const [typed, setTyped] = useState('');
  const [typedProblem, setTypedProblem] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const { wait, run } = useWait();
  const opener = useRef<HTMLButtonElement>(null);
  const address = useRef<HTMLInputElement>(null);
  const question = useRef<HTMLParagraphElement>(null);

  // Each step takes the pressed control out of the page: the keyboard's place moves to what replaced it.
  const stepShown = useRef(step.kind);
  useEffect(() => {
    const place = focusAfterStep(stepShown.current, step.kind);
    stepShown.current = step.kind;
    if (place === 'address') address.current?.focus();
    if (place === 'question') question.current?.focus();
    if (place === 'opener') opener.current?.focus();
  }, [step.kind]);

  // Closing the form forgets what was typed.
  const close = () => {
    setStep({ kind: 'closed' });
    setTyped('');
    setTypedProblem(null);
  };

  const check = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setOutcome(null);
    const friend = readFriendAddress(typed, props.holder);
    setTypedProblem(friend.ok ? null : typedFriendWords(friend.problem, locale));
    if (friend.ok) setStep({ kind: 'confirming', to: friend.to });
  };

  const give = async (to: string) => {
    if (props.busy) return;
    setOutcome(null);
    props.onGave(null);
    const { change } = await run((onStage) => changeThenRead(() => giveTicket(props.contractId, props.holder, to, ticket.number, onStage), props.onChanged), props.onBusy);
    if (change.ok) {
      props.onGave({ ok: true, hash: change.hash, words: t('tickets.gave', locale, { number: String(ticket.number), to: shortAddress(to) }) });
      return;
    }
    setStep({ kind: 'typing' });
    setOutcome({ ok: false, reason: change.reason, hash: change.hash, words: refusalWords('give', change, locale) });
  };

  if (ticket.used) {
    return (
      <TicketStub locale={locale} number={ticket.number} used>
        <p className="tix-quiet">{t('tickets.usedNote', locale)}</p>
      </TicketStub>
    );
  }

  return (
    <TicketStub locale={locale} number={ticket.number} used={false}>
      {step.kind === 'closed' ? (
        <Button disabled={props.busy} onClick={() => setStep({ kind: 'typing' })} ref={opener} size="sm" variant="outline">
          {t('tickets.giveAction', locale)}
        </Button>
      ) : null}

      {step.kind === 'typing' ? (
        <form className="flex w-full flex-col gap-3" noValidate onSubmit={check}>
          <Field data-invalid={typedProblem !== null}>
            <FieldLabel htmlFor={`${ids}-to`}>{t('tickets.giveTo', locale)}</FieldLabel>
            <Input
              aria-invalid={typedProblem !== null}
              autoCapitalize="characters"
              autoComplete="off"
              id={`${ids}-to`}
              onChange={(event) => setTyped(event.target.value)}
              ref={address}
              spellCheck={false}
              value={typed}
            />
            <FieldDescription>{t('tickets.giveToHint', locale)}</FieldDescription>
            {typedProblem === null ? null : <FieldError>{typedProblem}</FieldError>}
          </Field>
          <div className="flex flex-wrap gap-2">
            <Button disabled={props.busy} size="sm" type="submit" variant="secondary">
              {t('tickets.giveContinue', locale)}
            </Button>
            <Button onClick={close} size="sm" type="button" variant="ghost">
              {t('tickets.cancel', locale)}
            </Button>
          </div>
        </form>
      ) : null}

      {step.kind === 'confirming' ? (
        <div className="flex w-full flex-col items-start gap-3">
          <p className="tix-question" ref={question} tabIndex={-1}>
            {t('tickets.giveConfirm', locale, { number: String(ticket.number) })}
          </p>
          <p className="tix-address">{step.to}</p>
          <p className="tix-quiet">{t('tickets.giveConfirmNote', locale)}</p>
          <div className="flex flex-wrap items-start gap-2">
            <WaitButton busy={props.busy} locale={locale} onClick={() => void give(step.to)} size="sm" wait={wait}>
              {t('tickets.giveYes', locale)}
            </WaitButton>
            <Button disabled={wait !== null} onClick={close} size="sm" type="button" variant="ghost">
              {t('tickets.cancel', locale)}
            </Button>
          </div>
        </div>
      ) : null}

      <OutcomeLine locale={locale} outcome={outcome} />
    </TicketStub>
  );
}
