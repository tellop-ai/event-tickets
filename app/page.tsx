import { Badge } from '@/components/ui/badge';

import { getLocale, t } from '../lib/i18n/index.js';
import { TEST_MONEY_CONTRACT } from '../lib/stellar/deployment.ts';
import { loadContractRecord } from '../lib/stellar/server.ts';

import { TicketsArea } from './tickets-area.tsx';
import { HowItWorks } from './tickets-parts.tsx';

/**
 * The first page: Event Tickets, on Stellar's test network.
 *
 * A slim masthead says what the app is: its name, one sentence, and that it
 * runs on the test network with test XLM. Then the working part
 * (`tickets-area.tsx`): the event as a poster with its buy button, the
 * wallet, the wallet's tickets and, for the organizer, the door. Before the
 * contract is published it shows an example in their place. "How it works"
 * is drawn here and handed to the working part, which places it under the
 * tickets; the foot says what the tickets are built on.
 *
 * `data-tellop-app-marker` is what Tellop looks for to know that the page has
 * really drawn. Keep it on the outermost element of the first page.
 *
 * The tickets' contract is in `contracts/tickets/`. Its address comes only
 * from its record, which Tellop writes when the person publishes it: this page
 * reads that record on every request (never imports it: it is not there until
 * then) and hands the address down, or `null` before publishing. The test
 * money's address goes down too, from the kit's own constant, so the page can
 * show it for copying before publishing. This server code reaches no network:
 * every Stellar call runs in the browser, through `lib/stellar/`.
 */
export const dynamic = 'force-dynamic';

export default async function Page() {
  const locale = getLocale();
  const record = await loadContractRecord('tickets');
  const contractId = record.published ? record.contractId : null;

  return (
    <main className="tix-page" data-tellop-app-marker="ok">
      <div className="tix-shell">
        <header className="tix-masthead">
          <div className="tix-masthead-name">
            <h1 className="tix-title font-heading">{t('app.title', locale)}</h1>
            <p className="tix-tagline">{t('app.tagline', locale)}</p>
          </div>
          <div className="tix-masthead-facts">
            <Badge className="tix-network" variant="outline">
              {t('stellar.testNetwork', locale)}
            </Badge>
            <p className="tix-masthead-note">{t('stellar.testMoneyApp', locale)}</p>
          </div>
        </header>

        {/* A contract published again has a new address: the working part starts afresh for it. */}
        <TicketsArea contractId={contractId} key={contractId ?? 'not-published'} locale={locale} testMoneyContract={TEST_MONEY_CONTRACT}>
          <HowItWorks locale={locale} />
        </TicketsArea>

        <footer className="tix-foot">
          <p>{t('tickets.builtOn', locale)}</p>
        </footer>
      </div>
    </main>
  );
}
