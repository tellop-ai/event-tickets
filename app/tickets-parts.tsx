/**
 * The pieces the tickets page is drawn from. Each one only draws what it is
 * handed: no state, no wallet and no network, so the same piece draws the
 * example before anything is published and the real event after.
 *
 *  - {@link EventPoster}: the event as a gig poster: its name very large on the
 *    dark face and, under a perforation, a paper strip with its price, the
 *    tickets left and whatever the page puts there (the buy button).
 *  - {@link PosterReading}: the same poster while the event is being read,
 *    with quiet blocks where its name and figures will be.
 *  - {@link TicketStub}: one ticket drawn as a ticket: its number on the band,
 *    a perforation, then "Valid" or the "Used" stamp and whatever the page puts
 *    beside it (give to a friend).
 *  - {@link EmptyStub}: the outline of a ticket that is not there yet, with the
 *    words that say what brings one.
 *  - {@link HowItWorks}: the four steps, under the working part.
 *  - {@link PublishGuide}: what goes into each of the five values on Tellop's
 *    Stellar page before the contract is published.
 *
 * The look is in `globals.css`, "The Event Tickets page".
 */

import { Ticket as TicketIcon } from 'lucide-react';
import type { ReactNode } from 'react';

import { Badge } from '@/components/ui/badge';
import { Progress } from '@/components/ui/progress';
import { Skeleton } from '@/components/ui/skeleton';
import { Spinner } from '@/components/ui/spinner';

import { t } from '../lib/i18n/index.js';
import type { Locale } from '../lib/i18n/index.js';

import { CopyLine } from './copy-line.tsx';
import { leftWords, moneyWords } from './tickets-view.ts';
import type { EventFigures } from './tickets-view.ts';
import type { WalletSeen } from './wallet-seen.ts';

/**
 * How large the poster sets an event's name: a short name very large, a longer
 * one smaller, so every name fits its poster. Only the look reads it
 * (`.tix-poster-name[data-size]` in `globals.css`).
 */
export function nameSize(name: string): 'short' | 'medium' | 'long' {
  const letters = [...name.trim()].length;
  if (letters <= 18) return 'short';
  if (letters <= 30) return 'medium';
  return 'long';
}

/** The event as a poster. `example` marks figures that are not a real event's; `children` go on the paper strip, beside the figures. */
export function EventPoster(props: {
  readonly figures: EventFigures;
  readonly locale: Locale;
  readonly example?: boolean;
  readonly children?: ReactNode;
}) {
  const { figures, locale } = props;
  return (
    <article className="tix-poster">
      <div className="tix-poster-face">
        <p className="tix-poster-label">
          <TicketIcon aria-hidden="true" className="size-5" />
          {t('tickets.eventLabel', locale)}
          {props.example === true ? (
            <Badge className="tix-example" variant="secondary">
              {t('tickets.exampleBadge', locale)}
            </Badge>
          ) : null}
        </p>
        <h2 className="tix-poster-name font-heading" data-size={nameSize(figures.name)}>
          {figures.name}
        </h2>
        <p className="tix-poster-rule">{t('tickets.oneWalletMost', locale, { most: String(figures.mostPerWallet) })}</p>
      </div>
      <div className="tix-poster-stub">
        <dl className="tix-figures">
          <div className="tix-figure">
            <dt>{t('tickets.price', locale)}</dt>
            <dd>
              <span className="tix-figure-value">{moneyWords(figures.price, locale)}</span>
            </dd>
          </div>
          <div className="tix-figure">
            <dt>{t('tickets.leftLabel', locale)}</dt>
            <dd>
              {/* No ticket is left: "Sold out" is printed with the door's own stamp. */}
              {figures.left === 0 ? (
                <Badge className="tix-stamp tix-stamp-strip" variant="secondary">
                  {leftWords(figures, locale)}
                </Badge>
              ) : (
                <span className="tix-figure-value">{leftWords(figures, locale)}</span>
              )}
              <Progress aria-label={t('tickets.soldLabel', locale)} locale={locale} max={figures.ticketCount} value={figures.sold} />
              <span className="tix-quiet">
                {t('tickets.soldAndUsed', locale, { sold: String(figures.sold), used: String(figures.used) })}
              </span>
            </dd>
          </div>
        </dl>
        <div className="tix-poster-action">{props.children}</div>
      </div>
    </article>
  );
}

/**
 * The poster while the event is being read: the same face, perforation and
 * paper strip, with quiet blocks where the name, the figures and the button
 * will be, so the page keeps its shape when the event arrives. The words say
 * what is happening; the blocks say nothing to a screen reader.
 */
export function PosterReading({ locale }: { readonly locale: Locale }) {
  return (
    <div className="tix-poster">
      <div className="tix-poster-face">
        <p className="tix-poster-label">
          <TicketIcon aria-hidden="true" className="size-5" />
          {t('tickets.eventLabel', locale)}
        </p>
        <Skeleton aria-hidden="true" className="tix-ghost-name" />
        <p className="tix-reading-words" role="status">
          <Spinner aria-hidden="true" aria-label={undefined} className="size-5 motion-reduce:animate-none" role={undefined} />
          {t('tickets.eventReading', locale)}
        </p>
      </div>
      <div aria-hidden="true" className="tix-poster-stub">
        <div className="tix-figures">
          <div className="tix-figure">
            <Skeleton className="tix-ghost-label motion-reduce:animate-none" />
            <Skeleton className="tix-ghost-value motion-reduce:animate-none" />
          </div>
          <div className="tix-figure">
            <Skeleton className="tix-ghost-label motion-reduce:animate-none" />
            <Skeleton className="tix-ghost-value motion-reduce:animate-none" />
            <Skeleton className="tix-ghost-meter motion-reduce:animate-none" />
            <Skeleton className="tix-ghost-line motion-reduce:animate-none" />
          </div>
        </div>
        <Skeleton className="tix-ghost-button motion-reduce:animate-none" />
      </div>
    </div>
  );
}

/** One ticket, drawn as a ticket: its number on the band, then its state and `children` on the paper beside it. */
export function TicketStub(props: {
  readonly number: number;
  readonly used: boolean;
  readonly locale: Locale;
  readonly children?: ReactNode;
}) {
  const { locale } = props;
  return (
    <li className="tix-ticket" data-used={props.used ? 'true' : 'false'}>
      <div className="tix-ticket-band">
        <span className="tix-ticket-no">{t('tickets.numberLabel', locale)}</span>
        <span className="tix-ticket-number">{props.number}</span>
      </div>
      <div className="tix-ticket-body">
        {props.used ? (
          <Badge className="tix-stamp" variant="secondary">
            {t('tickets.used', locale)}
          </Badge>
        ) : (
          <Badge className="tix-valid">{t('tickets.valid', locale)}</Badge>
        )}
        {props.children}
      </div>
    </li>
  );
}

/**
 * A place where a ticket will be: a stub's outline, with a dash where the
 * number will stand and, on the paper side, the words that say what brings a
 * ticket. The outline is only a shape: a screen reader hears the words alone.
 */
export function EmptyStub(props: { readonly locale: Locale; readonly children: ReactNode }) {
  return (
    <div className="tix-empty">
      <div aria-hidden="true" className="tix-empty-band">
        <span className="tix-ticket-no">{t('tickets.numberLabel', props.locale)}</span>
        <span className="tix-empty-number" />
      </div>
      <p className="tix-empty-words">{props.children}</p>
    </div>
  );
}

/** What the app shows about Stellar, and the four steps of an event, from the organizer's opening to the door. */
export function HowItWorks({ locale }: { readonly locale: Locale }) {
  const steps = [
    { title: t('tickets.how1Title', locale), words: t('tickets.how1', locale) },
    { title: t('tickets.how2Title', locale), words: t('tickets.how2', locale) },
    { title: t('tickets.how3Title', locale), words: t('tickets.how3', locale) },
    { title: t('tickets.how4Title', locale), words: t('tickets.how4', locale) },
  ];
  return (
    <section aria-labelledby="how-it-works" className="tix-how">
      <div className="tix-how-head">
        <h2 className="tix-heading font-heading" id="how-it-works">
          {t('tickets.howTitle', locale)}
        </h2>
        <p className="tix-lead">{t('tickets.showsStellar', locale)}</p>
      </div>
      <ol className="tix-steps">
        {steps.map((step, at) => (
          <li className="tix-step" key={step.title}>
            <span aria-hidden="true" className="tix-step-number">
              {at + 1}
            </span>
            <h3 className="tix-step-title">{step.title}</h3>
            <p className="tix-step-words">{step.words}</p>
          </li>
        ))}
      </ol>
    </section>
  );
}

/**
 * What a person fills in on Tellop's Stellar page before they publish: one
 * entry for each of the contract's five values, under the name that page
 * gives it. The test money's address is shown for copying (`testMoneyContract`
 * comes from the kit's own constant, handed down by the server page), and so
 * is the connected wallet's own address, for the organizer's value.
 */
export function PublishGuide(props: { readonly locale: Locale; readonly testMoneyContract: string; readonly wallet: WalletSeen }) {
  const { locale, wallet } = props;
  return (
    <section aria-labelledby="before-publishing" className="tix-guide">
      <div className="tix-guide-head">
        <h2 className="tix-heading font-heading" id="before-publishing">
          {t('tickets.notPublishedTitle', locale)}
        </h2>
        <p className="tix-lead">{t('tickets.notPublishedIntro', locale)}</p>
      </div>
      <ol className="tix-values">
        <li>
          <h3 className="tix-value-name">{t('tickets.valueOwnerName', locale)}</h3>
          <p>{t('tickets.valueOwner', locale)}</p>
          {wallet.kind === 'connected' ? (
            <CopyLine label={t('tickets.yourAddress', locale)} locale={locale} value={wallet.address} />
          ) : (
            <p className="tix-quiet">{t('tickets.yourAddressLater', locale)}</p>
          )}
        </li>
        <li>
          <h3 className="tix-value-name">{t('tickets.valueMoneyName', locale)}</h3>
          <p>{t('tickets.valueMoney', locale)}</p>
          <CopyLine label={t('tickets.moneyAddress', locale)} locale={locale} value={props.testMoneyContract} />
        </li>
        <li>
          <h3 className="tix-value-name">{t('tickets.valuePriceName', locale)}</h3>
          <p>{t('tickets.valuePrice', locale)}</p>
        </li>
        <li>
          <h3 className="tix-value-name">{t('tickets.valueCountName', locale)}</h3>
          <p>{t('tickets.valueCount', locale)}</p>
        </li>
        <li>
          <h3 className="tix-value-name">{t('tickets.valueNameName', locale)}</h3>
          <p>{t('tickets.valueName', locale)}</p>
        </li>
      </ol>
      <p className="tix-guide-then">{t('tickets.thenPublish', locale)}</p>
    </section>
  );
}
