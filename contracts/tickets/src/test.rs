//! One test for each promise of the tickets contract: the publish, a buy, a
//! give, the door, the owner's money and every refusal, each limit exactly on
//! it and one on each side. No test reaches the network or reads a file.
extern crate std;

use super::*;
use soroban_sdk::{
    testutils::{
        storage::{Instance as _, Persistent as _},
        Address as _, EnvTestConfig, Events as _, Ledger as _, MockAuth, MockAuthInvoke,
    },
    token::{StellarAssetClient, TokenClient},
    Env, Event as _, IntoVal, InvokeError,
};
use std::vec::Vec as StdVec;
use stellar_tokens::non_fungible::{Mint, Transfer};

/// The test money's smallest units in one test XLM, written out here so that a change to the contract's own count fails a test.
const XLM: i128 = 10_000_000;
/// The ticket price most tests use, in whole test XLM.
const PRICE: u32 = 5;
/// That price in the test money's smallest units.
const PAID: i128 = 5 * XLM;
const NAME: &str = "Violet Night Live";

/// OpenZeppelin's two refusals that these tests meet.
const NO_SUCH_TICKET: u32 = 200;
const NOT_THE_HOLDER: u32 = 201;

/// Ledger counts written out here, not taken from the contract.
const ONE_DAY: u32 = 17_280;
const THIRTY_DAYS: u32 = 30 * ONE_DAY;

/// A test environment that writes no snapshot files.
fn new_env() -> Env {
    Env::new_with_config(EnvTestConfig {
        capture_snapshot_at_drop: false,
    })
}

/// A refusal by its number, as a call with a plain answer gives it.
fn refusal(code: u32) -> soroban_sdk::Error {
    soroban_sdk::Error::from_contract_error(code)
}

/// One published event, on a registered asset contract that stands in for the test money.
struct Event {
    e: Env,
    id: Address,
    tickets: TicketsClient<'static>,
    money: Address,
    owner: Address,
}

impl Event {
    /// Publishes the contract with its five values, as Tellop's publish does: no signature is mocked yet.
    fn new(price: u32, count: u32, name: &str) -> Event {
        let e = new_env();
        let owner = Address::generate(&e);
        let money = e.register_stellar_asset_contract_v2(Address::generate(&e)).address();
        // Registered first: a constructor that asked for a signature fails here, as at publish.
        let id = e.register(
            Tickets,
            TicketsArgs::__constructor(&owner, &money, &price, &count, &String::from_str(&e, name)),
        );
        let tickets = TicketsClient::new(&e, &id);
        Event { e, id, tickets, money, owner }
    }

    /// An event of `count` tickets at 5 test XLM each.
    fn with_tickets(count: u32) -> Event {
        Event::new(PRICE, count, NAME)
    }

    /// A new wallet holding `units` of test money. Every signature is mocked from here on.
    fn wallet(&self, units: i128) -> Address {
        self.e.mock_all_auths();
        let wallet = Address::generate(&self.e);
        if units > 0 {
            StellarAssetClient::new(&self.e, &self.money).mint(&wallet, &units);
        }
        wallet
    }

    /// A new wallet with 100 test XLM that has bought `count` tickets.
    fn buyer_of(&self, count: u32) -> Address {
        let buyer = self.wallet(100 * XLM);
        for _ in 0..count {
            self.tickets.buy(&buyer);
        }
        buyer
    }

    fn money_of(&self, who: &Address) -> i128 {
        TokenClient::new(&self.e, &self.money).balance(who)
    }

    /// The ticket numbers `holder` has, smallest first.
    fn numbers_of(&self, holder: &Address) -> StdVec<u32> {
        let mut numbers: StdVec<u32> = self.tickets.tickets_of(holder).iter().map(|ticket| ticket.number).collect();
        numbers.sort();
        numbers
    }

    /// The events this contract reported in the last call.
    fn own_events(&self) -> soroban_sdk::testutils::ContractEvents {
        self.e.events().all().filter_by_contract(&self.id)
    }

    /// Whether `call` goes through when exactly `signer` signs `invoke`, with the calls it makes below it.
    fn signed_by(&self, signer: &Address, invoke: MockAuthInvoke, call: impl FnOnce(&TicketsClient) -> bool) -> bool {
        call(&self.tickets.mock_auths(&[MockAuth { address: signer, invoke: &invoke }]))
    }

    /// `buy(buyer)` with exactly `signer`'s signature for the buy and its payment: whether it went through.
    fn buy_signed_by(&self, signer: &Address, buyer: &Address) -> bool {
        let payment = MockAuthInvoke {
            contract: &self.money,
            fn_name: "transfer",
            args: (buyer, &self.id, PAID).into_val(&self.e),
            sub_invokes: &[],
        };
        let buy = MockAuthInvoke {
            contract: &self.id,
            fn_name: "buy",
            args: (buyer,).into_val(&self.e),
            sub_invokes: &[payment],
        };
        self.signed_by(signer, buy, |tickets| tickets.try_buy(buyer).is_ok())
    }

    /// `transfer(from, to, number)` with exactly `signer`'s signature for it: whether it went through.
    fn give_signed_by(&self, signer: &Address, from: &Address, to: &Address, number: u32) -> bool {
        let give = MockAuthInvoke {
            contract: &self.id,
            fn_name: "transfer",
            args: (from, to, number).into_val(&self.e),
            sub_invokes: &[],
        };
        self.signed_by(signer, give, |tickets| tickets.try_transfer(from, to, &number).is_ok())
    }

    /// `mark_used(number)` with exactly `signer`'s signature for it: whether it went through.
    fn mark_used_signed_by(&self, signer: &Address, number: u32) -> bool {
        let mark = MockAuthInvoke {
            contract: &self.id,
            fn_name: "mark_used",
            args: (number,).into_val(&self.e),
            sub_invokes: &[],
        };
        self.signed_by(signer, mark, |tickets| tickets.try_mark_used(&number).is_ok())
    }

    /// `take_money()` with exactly `signer`'s signature for it: whether it went through.
    fn take_money_signed_by(&self, signer: &Address) -> bool {
        let take = MockAuthInvoke {
            contract: &self.id,
            fn_name: "take_money",
            args: ().into_val(&self.e),
            sub_invokes: &[],
        };
        self.signed_by(signer, take, |tickets| tickets.try_take_money().is_ok())
    }

    fn instance_ttl(&self) -> u32 {
        self.e.as_contract(&self.id, || self.e.storage().instance().get_ttl())
    }

    /// Moves the network on by `ledgers`.
    fn later(&self, ledgers: u32) {
        let now = self.e.ledger().sequence();
        self.e.ledger().set_sequence_number(now + ledgers);
    }
}

// ------------------------------------------------------------------- publish

#[test]
fn a_new_event_has_every_ticket_left_and_its_publish_asks_for_no_signature() {
    let event = Event::with_tickets(100);
    // Checked before any other call, so it is the publish's own list.
    assert!(event.e.auths().is_empty());
    // Every read answers with no signature mocked.
    assert_eq!(
        event.tickets.event_info(),
        EventInfo {
            event_name: String::from_str(&event.e, "Violet Night Live"),
            owner: event.owner.clone(),
            money_contract: event.money.clone(),
            ticket_price: 50_000_000,
            ticket_count: 100,
            tickets_sold: 0,
            tickets_used: 0,
            money_waiting: 0,
            most_per_wallet: 4,
        }
    );
    assert_eq!(event.tickets.name(), String::from_str(&event.e, "Violet Night Live"));
    assert_eq!(event.tickets.symbol(), String::from_str(&event.e, "TICKET"));
    let nobody = Address::generate(&event.e);
    assert_eq!(event.tickets.balance(&nobody), 0);
    assert_eq!(event.tickets.tickets_of(&nobody).len(), 0);
}

#[test]
fn the_price_is_from_1_to_1000_whole_test_xlm() {
    assert_eq!(Event::new(1, 10, NAME).tickets.event_info().ticket_price, 10_000_000);
    assert_eq!(Event::new(1_000, 10, NAME).tickets.event_info().ticket_price, 10_000_000_000);
}

#[test]
#[should_panic(expected = "Error(Contract, #900)")]
fn a_price_of_0_is_refused() {
    Event::new(0, 10, NAME);
}

#[test]
#[should_panic(expected = "Error(Contract, #900)")]
fn a_price_of_1001_is_refused() {
    Event::new(1_001, 10, NAME);
}

#[test]
fn an_event_has_from_1_to_500_tickets() {
    assert_eq!(Event::with_tickets(1).tickets.event_info().ticket_count, 1);
    assert_eq!(Event::with_tickets(500).tickets.event_info().ticket_count, 500);
}

#[test]
#[should_panic(expected = "Error(Contract, #901)")]
fn an_event_of_0_tickets_is_refused() {
    Event::with_tickets(0);
}

#[test]
#[should_panic(expected = "Error(Contract, #901)")]
fn an_event_of_501_tickets_is_refused() {
    Event::with_tickets(501);
}

#[test]
fn the_name_is_from_1_to_40_bytes() {
    assert_eq!(Event::new(PRICE, 10, "A").tickets.name().len(), 1);
    let forty = "A".repeat(40);
    assert_eq!(Event::new(PRICE, 10, &forty).tickets.name(), String::from_str(&new_env(), &forty));
    // A Turkish letter such as ş takes 2 bytes: 20 of them are exactly 40.
    assert_eq!(Event::new(PRICE, 10, &"ş".repeat(20)).tickets.name().len(), 40);
}

#[test]
#[should_panic(expected = "Error(Contract, #902)")]
fn an_empty_name_is_refused() {
    Event::new(PRICE, 10, "");
}

#[test]
#[should_panic(expected = "Error(Contract, #902)")]
fn a_name_of_41_bytes_is_refused() {
    Event::new(PRICE, 10, &"A".repeat(41));
}

#[test]
#[should_panic(expected = "Error(Contract, #902)")]
fn a_name_of_20_letters_and_one_more_byte_than_40_is_refused() {
    // 20 two-byte letters and one plain letter: 21 letters, 41 bytes.
    Event::new(PRICE, 10, &std::format!("{}A", "ş".repeat(20)));
}

#[test]
#[should_panic(expected = "Error(Contract, #903)")]
fn the_contract_itself_as_owner_is_refused() {
    let e = new_env();
    let at = Address::generate(&e);
    let money = Address::generate(&e);
    e.register_at(
        &at,
        Tickets,
        TicketsArgs::__constructor(&at, &money, &PRICE, &10, &String::from_str(&e, NAME)),
    );
}

#[test]
#[should_panic(expected = "Error(Contract, #904)")]
fn the_contract_itself_as_the_test_money_is_refused() {
    let e = new_env();
    let at = Address::generate(&e);
    let owner = Address::generate(&e);
    e.register_at(
        &at,
        Tickets,
        TicketsArgs::__constructor(&owner, &at, &PRICE, &10, &String::from_str(&e, NAME)),
    );
}

#[test]
#[should_panic(expected = "Error(Contract, #911)")]
fn the_test_moneys_contract_as_owner_is_refused() {
    // The mistake this guards: one address pasted into both "Owner" and "Money contract".
    let e = new_env();
    let money = e.register_stellar_asset_contract_v2(Address::generate(&e)).address();
    e.register(
        Tickets,
        TicketsArgs::__constructor(&money, &money, &PRICE, &10, &String::from_str(&e, NAME)),
    );
}

// ----------------------------------------------------------------------- buy

#[test]
fn a_buy_moves_the_price_to_the_contract_and_gives_ticket_number_1() {
    let event = Event::with_tickets(100);
    // 7 test XLM and 3 of its smallest units, so every unit is counted.
    let ada = event.wallet(7 * XLM + 3);
    assert_eq!(event.tickets.buy(&ada), 1);
    // Exactly the buyer signed, and the contract reported one new ticket.
    assert_eq!(event.e.auths().len(), 1);
    assert_eq!(event.e.auths()[0].0, ada);
    assert_eq!(
        event.own_events(),
        std::vec![Mint { to: ada.clone(), token_id: 1 }.to_xdr(&event.e, &event.id)]
    );
    assert_eq!(event.money_of(&ada), 2 * XLM + 3);
    assert_eq!(event.money_of(&event.id), 5 * XLM);
    let info = event.tickets.event_info();
    assert_eq!((info.tickets_sold, info.tickets_used, info.money_waiting), (1, 0, 5 * XLM));
    let ticket = TicketInfo { number: 1, holder: ada.clone(), used: false };
    assert_eq!(event.tickets.ticket(&1), ticket);
    assert_eq!(event.tickets.tickets_of(&ada), soroban_sdk::vec![&event.e, ticket]);
    assert_eq!(event.tickets.owner_of(&1), ada);
    assert_eq!(event.tickets.balance(&ada), 1);
}

#[test]
fn the_buyer_alone_signs_a_buy_and_its_payment() {
    let event = Event::with_tickets(100);
    let ada = event.wallet(100 * XLM);
    let bo = event.wallet(100 * XLM);
    // Nobody signed.
    event.e.set_auths(&[]);
    assert!(event.tickets.try_buy(&ada).is_err());
    // Another wallet signed a buy in the buyer's name.
    assert!(!event.buy_signed_by(&bo, &ada));
    assert_eq!(event.tickets.event_info().tickets_sold, 0);
    assert_eq!(event.money_of(&ada), 100 * XLM);
    // The buyer's one signature covers the buy and the payment below it.
    assert!(event.buy_signed_by(&ada, &ada));
    assert_eq!(event.tickets.owner_of(&1), ada);
    assert_eq!(event.money_of(&ada), 95 * XLM);
}

#[test]
fn tickets_are_numbered_from_1_in_the_order_they_are_bought() {
    let event = Event::with_tickets(100);
    let (ada, bo) = (event.wallet(100 * XLM), event.wallet(100 * XLM));
    assert_eq!(event.tickets.buy(&ada), 1);
    assert_eq!(event.tickets.buy(&bo), 2);
    assert_eq!(event.tickets.buy(&ada), 3);
    assert_eq!(event.numbers_of(&ada), [1, 3]);
    assert_eq!(event.numbers_of(&bo), [2]);
    assert_eq!(event.tickets.event_info().tickets_sold, 3);
}

#[test]
fn the_last_ticket_sells_and_then_the_event_is_sold_out() {
    // An event of one ticket, the smallest there is.
    let small = Event::with_tickets(1);
    let ada = small.wallet(100 * XLM);
    assert_eq!(small.tickets.buy(&ada), 1);
    assert_eq!(small.tickets.try_buy(&ada), Err(Ok(Error::SoldOut)));

    let event = Event::with_tickets(2);
    let (ada, bo, cy) = (event.wallet(100 * XLM), event.wallet(100 * XLM), event.wallet(100 * XLM));
    // One below the count, then exactly on it, then one above.
    assert_eq!(event.tickets.buy(&ada), 1);
    assert_eq!(event.tickets.buy(&bo), 2);
    assert_eq!(event.tickets.try_buy(&cy), Err(Ok(Error::SoldOut)));
    // The refused buyer paid nothing, and no ticket 3 exists.
    assert_eq!(event.money_of(&cy), 100 * XLM);
    assert_eq!(event.tickets.event_info().tickets_sold, 2);
    assert_eq!(event.tickets.try_owner_of(&3), Err(Ok(refusal(NO_SUCH_TICKET))));
}

#[test]
fn a_wallet_buys_a_4th_ticket_and_not_a_5th() {
    let event = Event::with_tickets(100);
    let ada = event.buyer_of(3);
    assert_eq!(event.tickets.buy(&ada), 4);
    assert_eq!(event.tickets.balance(&ada), 4);
    assert_eq!(event.tickets.try_buy(&ada), Err(Ok(Error::WalletHasMost)));
    assert_eq!(event.money_of(&ada), 80 * XLM);
    assert_eq!(event.tickets.event_info().tickets_sold, 4);
    // With one given away it holds 3, and may buy again.
    event.tickets.transfer(&ada, &event.wallet(0), &2);
    assert_eq!(event.tickets.buy(&ada), 5);
    assert_eq!(event.numbers_of(&ada), [1, 3, 4, 5]);
}

#[test]
fn a_buyer_needs_the_whole_price() {
    let event = Event::with_tickets(100);
    // One unit below the price: refused, and nothing moves.
    let short = event.wallet(PAID - 1);
    assert_eq!(event.tickets.try_buy(&short), Err(Ok(Error::NotEnoughTestMoney)));
    assert_eq!(event.money_of(&short), PAID - 1);
    assert_eq!(event.money_of(&event.id), 0);
    // Exactly the price: the wallet is left with nothing.
    let exact = event.wallet(PAID);
    assert_eq!(event.tickets.buy(&exact), 1);
    assert_eq!(event.money_of(&exact), 0);
    // One unit above: that unit is left.
    let over = event.wallet(PAID + 1);
    assert_eq!(event.tickets.buy(&over), 2);
    assert_eq!(event.money_of(&over), 1);
    assert_eq!(event.money_of(&event.id), 2 * PAID);
}

// ---------------------------------------------------------------------- give

#[test]
fn a_holder_gives_a_ticket_to_a_friend() {
    let event = Event::with_tickets(100);
    let ada = event.buyer_of(1);
    let bo = event.wallet(0);
    event.tickets.transfer(&ada, &bo, &1);
    // Exactly the holder signed, and the contract reported the move.
    assert_eq!(event.e.auths().len(), 1);
    assert_eq!(event.e.auths()[0].0, ada);
    assert_eq!(
        event.own_events(),
        std::vec![Transfer { from: ada.clone(), to: bo.clone(), token_id: 1 }.to_xdr(&event.e, &event.id)]
    );
    assert_eq!(event.tickets.ticket(&1), TicketInfo { number: 1, holder: bo.clone(), used: false });
    assert!(event.numbers_of(&ada).is_empty());
    assert_eq!(event.numbers_of(&bo), [1]);
    // A give moves a ticket; it sells none and moves no test XLM.
    let info = event.tickets.event_info();
    assert_eq!((info.tickets_sold, info.money_waiting), (1, PAID));
    assert_eq!(event.money_of(&bo), 0);
}

#[test]
fn a_give_takes_the_ticket_out_of_one_list_and_into_the_other() {
    let event = Event::with_tickets(100);
    let ada = event.buyer_of(3);
    let bo = event.buyer_of(1);
    event.tickets.transfer(&ada, &bo, &1);
    assert_eq!(event.numbers_of(&ada), [2, 3]);
    assert_eq!(event.numbers_of(&bo), [1, 4]);
    event.tickets.transfer(&bo, &ada, &4);
    assert_eq!(event.numbers_of(&ada), [2, 3, 4]);
    assert_eq!(event.numbers_of(&bo), [1]);
}

#[test]
fn only_the_holder_gives_a_ticket() {
    let event = Event::with_tickets(100);
    let ada = event.buyer_of(1);
    let bo = event.wallet(0);
    // Nobody signed.
    event.e.set_auths(&[]);
    assert!(event.tickets.try_transfer(&ada, &bo, &1).is_err());
    // Another wallet signed a give in the holder's name.
    assert!(!event.give_signed_by(&bo, &ada, &bo, 1));
    // Another wallet signed a give in its own name: OpenZeppelin refuses, as it does not hold the ticket.
    event.e.mock_all_auths();
    assert_eq!(
        event.tickets.try_transfer(&bo, &bo, &1),
        Err(Err(InvokeError::Contract(NOT_THE_HOLDER)))
    );
    assert_eq!(event.tickets.owner_of(&1), ada);
    // The holder's own signature is enough.
    assert!(event.give_signed_by(&ada, &ada, &bo, 1));
    assert_eq!(event.tickets.owner_of(&1), bo);
}

#[test]
fn a_used_ticket_cannot_be_given_away() {
    let event = Event::with_tickets(100);
    let ada = event.buyer_of(2);
    let bo = event.wallet(0);
    event.tickets.mark_used(&1);
    assert_eq!(event.tickets.try_transfer(&ada, &bo, &1), Err(Ok(Error::TicketAlreadyUsed)));
    // Not even to its holder's own wallet: a used ticket takes no give at all.
    assert_eq!(event.tickets.try_transfer(&ada, &ada, &1), Err(Ok(Error::TicketAlreadyUsed)));
    assert_eq!(event.tickets.owner_of(&1), ada);
    // The ticket beside it is not used, and still moves.
    event.tickets.transfer(&ada, &bo, &2);
    assert_eq!(event.tickets.owner_of(&2), bo);
}

#[test]
fn a_ticket_is_never_given_to_the_contract_itself() {
    let event = Event::with_tickets(100);
    let ada = event.buyer_of(1);
    assert_eq!(event.tickets.try_transfer(&ada, &event.id, &1), Err(Ok(Error::TicketToContract)));
    assert_eq!(event.tickets.owner_of(&1), ada);
}

#[test]
fn a_friend_takes_a_4th_ticket_and_not_a_5th() {
    let event = Event::with_tickets(100);
    let ada = event.buyer_of(2);
    let bo = event.buyer_of(3);
    // Bo holds 3: one more is the 4th.
    event.tickets.transfer(&ada, &bo, &1);
    assert_eq!(event.tickets.balance(&bo), 4);
    // Bo holds 4: a 5th is refused, and stays with its holder.
    assert_eq!(event.tickets.try_transfer(&ada, &bo, &2), Err(Ok(Error::WalletHasMost)));
    assert_eq!(event.tickets.owner_of(&2), ada);
    assert_eq!(event.numbers_of(&bo), [1, 3, 4, 5]);
}

#[test]
fn a_give_to_the_holders_own_wallet_changes_nothing() {
    let event = Event::with_tickets(100);
    // Even a wallet that holds 4 may name itself: it still holds 4 afterwards.
    let ada = event.buyer_of(4);
    event.tickets.transfer(&ada, &ada, &2);
    assert_eq!(event.numbers_of(&ada), [1, 2, 3, 4]);
    assert_eq!(event.tickets.balance(&ada), 4);
}

#[test]
fn a_number_that_no_ticket_has_is_refused_by_every_call_that_names_one() {
    let event = Event::with_tickets(100);
    let ada = event.buyer_of(2);
    let bo = event.wallet(0);
    // Numbers start at 1 and end at the last ticket sold: 0 and 3 are no tickets, 2 is one.
    for number in [0, 3] {
        assert_eq!(event.tickets.try_ticket(&number), Err(Ok(refusal(NO_SUCH_TICKET))));
        assert_eq!(event.tickets.try_owner_of(&number), Err(Ok(refusal(NO_SUCH_TICKET))));
        assert_eq!(
            event.tickets.try_mark_used(&number),
            Err(Err(InvokeError::Contract(NO_SUCH_TICKET)))
        );
        assert_eq!(
            event.tickets.try_transfer(&ada, &bo, &number),
            Err(Err(InvokeError::Contract(NO_SUCH_TICKET)))
        );
    }
    assert_eq!(event.tickets.ticket(&2).holder, ada);
    assert_eq!(event.tickets.event_info().tickets_used, 0);
}

// ------------------------------------------------------------------ the door

#[test]
fn the_owner_marks_a_ticket_used_once_only() {
    let event = Event::with_tickets(100);
    let ada = event.buyer_of(2);
    event.tickets.mark_used(&2);
    // Exactly the owner signed, and the contract reported the ticket and its holder.
    assert_eq!(event.e.auths().len(), 1);
    assert_eq!(event.e.auths()[0].0, event.owner);
    assert_eq!(
        event.own_events(),
        std::vec![TicketMarkedUsed { number: 2, holder: ada.clone() }.to_xdr(&event.e, &event.id)]
    );
    assert_eq!(event.tickets.ticket(&2), TicketInfo { number: 2, holder: ada.clone(), used: true });
    assert_eq!(event.tickets.event_info().tickets_used, 1);
    // A second time is refused, and counts nothing.
    assert_eq!(event.tickets.try_mark_used(&2), Err(Ok(Error::TicketAlreadyUsed)));
    assert_eq!(event.tickets.event_info().tickets_used, 1);
    // The used ticket stays with its holder, beside the one that is not used.
    assert_eq!(
        event.tickets.tickets_of(&ada),
        soroban_sdk::vec![
            &event.e,
            TicketInfo { number: 1, holder: ada.clone(), used: false },
            TicketInfo { number: 2, holder: ada.clone(), used: true },
        ]
    );
}

#[test]
fn only_the_owner_marks_a_ticket_used() {
    let event = Event::with_tickets(100);
    let ada = event.buyer_of(1);
    // Nobody signed.
    event.e.set_auths(&[]);
    assert!(event.tickets.try_mark_used(&1).is_err());
    // The ticket's own holder signed: the door is the owner's alone.
    assert!(!event.mark_used_signed_by(&ada, 1));
    assert!(!event.tickets.ticket(&1).used);
    assert_eq!(event.tickets.event_info().tickets_used, 0);
    // The owner's own signature is enough.
    assert!(event.mark_used_signed_by(&event.owner, 1));
    assert!(event.tickets.ticket(&1).used);
}

// ----------------------------------------------------------- the owner's money

#[test]
fn the_owner_takes_all_the_collected_test_xlm_to_the_last_unit() {
    let event = Event::new(7, 100, NAME);
    let ada = event.wallet(100 * XLM + 9);
    let bo = event.wallet(50 * XLM + 1);
    event.tickets.buy(&ada);
    event.tickets.buy(&ada);
    event.tickets.buy(&bo);
    assert_eq!(event.tickets.event_info().money_waiting, 21 * XLM);
    assert_eq!(event.money_of(&event.id), 21 * XLM);

    assert_eq!(event.tickets.take_money(), 21 * XLM);
    // Exactly the owner signed.
    assert_eq!(event.e.auths().len(), 1);
    assert_eq!(event.e.auths()[0].0, event.owner);
    assert_eq!(event.money_of(&event.owner), 21 * XLM);
    assert_eq!(event.money_of(&event.id), 0);
    assert_eq!(event.tickets.event_info().money_waiting, 0);
    // Nothing is waiting now: a second take is refused.
    assert_eq!(event.tickets.try_take_money(), Err(Ok(Error::NothingToTake)));

    // A later buy waits for the next take.
    event.tickets.buy(&bo);
    assert_eq!(event.tickets.event_info().money_waiting, 7 * XLM);
    assert_eq!(event.tickets.take_money(), 7 * XLM);
    // What the buyers paid is what the owner has, and the contract holds nothing.
    let paid = (100 * XLM + 9 - event.money_of(&ada)) + (50 * XLM + 1 - event.money_of(&bo));
    assert_eq!(paid, 28 * XLM);
    assert_eq!(event.money_of(&event.owner), paid);
    assert_eq!(event.money_of(&event.id), 0);
    assert_eq!(event.money_of(&ada), 86 * XLM + 9);
    assert_eq!(event.money_of(&bo), 36 * XLM + 1);
}

#[test]
fn only_the_owner_takes_the_money() {
    let event = Event::with_tickets(100);
    let ada = event.buyer_of(1);
    // Nobody signed.
    event.e.set_auths(&[]);
    assert!(event.tickets.try_take_money().is_err());
    // A buyer signed.
    assert!(!event.take_money_signed_by(&ada));
    assert_eq!(event.money_of(&event.id), PAID);
    assert_eq!(event.tickets.event_info().money_waiting, PAID);
    // The owner's own signature is enough.
    assert!(event.take_money_signed_by(&event.owner));
    assert_eq!(event.money_of(&event.owner), PAID);
}

#[test]
fn test_xlm_sent_straight_to_the_contract_is_not_counted_and_stays_there() {
    let event = Event::with_tickets(100);
    event.e.mock_all_auths();
    StellarAssetClient::new(&event.e, &event.money).mint(&event.id, &(3 * XLM));
    // It bought no ticket, so nothing waits for the owner.
    assert_eq!(event.tickets.event_info().money_waiting, 0);
    assert_eq!(event.tickets.try_take_money(), Err(Ok(Error::NothingToTake)));
    // After a buy, the owner takes the ticket's price and no more.
    event.buyer_of(1);
    assert_eq!(event.tickets.take_money(), PAID);
    assert_eq!(event.money_of(&event.owner), PAID);
    assert_eq!(event.money_of(&event.id), 3 * XLM);
}

// --------------------------------------------------------------- staying alive

#[test]
fn the_publish_keeps_the_contracts_record_alive_for_30_days() {
    // Read before any other call, so it is the publish's own doing.
    assert_eq!(Event::with_tickets(100).instance_ttl(), THIRTY_DAYS);
}

// Each change below is made twice: one ledger short of a day after the last
// top-up, when more than 29 days are left and a change adds nothing, and one
// ledger later, when exactly 29 days are left and the change tops the record
// up to 30 again. Nothing else is called in between, so each top-up is that
// change's own.

#[test]
fn a_buy_keeps_the_contracts_record_alive_for_30_days() {
    let event = Event::with_tickets(100);
    let ada = event.wallet(100 * XLM);
    event.later(ONE_DAY - 1);
    event.tickets.buy(&ada);
    assert_eq!(event.instance_ttl(), THIRTY_DAYS - (ONE_DAY - 1));
    event.later(1);
    event.tickets.buy(&ada);
    assert_eq!(event.instance_ttl(), THIRTY_DAYS);
}

#[test]
fn a_give_keeps_the_contracts_record_alive_for_30_days() {
    let event = Event::with_tickets(100);
    let ada = event.buyer_of(2);
    let bo = event.wallet(0);
    event.later(ONE_DAY - 1);
    event.tickets.transfer(&ada, &bo, &1);
    assert_eq!(event.instance_ttl(), THIRTY_DAYS - (ONE_DAY - 1));
    event.later(1);
    event.tickets.transfer(&ada, &bo, &2);
    assert_eq!(event.instance_ttl(), THIRTY_DAYS);
}

#[test]
fn the_door_keeps_the_contracts_record_alive_for_30_days() {
    let event = Event::with_tickets(100);
    event.buyer_of(2);
    event.later(ONE_DAY - 1);
    event.tickets.mark_used(&1);
    assert_eq!(event.instance_ttl(), THIRTY_DAYS - (ONE_DAY - 1));
    event.later(1);
    event.tickets.mark_used(&2);
    assert_eq!(event.instance_ttl(), THIRTY_DAYS);
}

#[test]
fn taking_the_money_keeps_the_contracts_record_alive_for_30_days() {
    let event = Event::with_tickets(100);
    let ada = event.buyer_of(1);
    event.later(ONE_DAY - 1);
    event.tickets.take_money();
    // A second ticket's price for the second take: this buy adds nothing either, with more than 29 days left.
    event.tickets.buy(&ada);
    assert_eq!(event.instance_ttl(), THIRTY_DAYS - (ONE_DAY - 1));
    event.later(1);
    event.tickets.take_money();
    assert_eq!(event.instance_ttl(), THIRTY_DAYS);
}

#[test]
fn a_used_ticket_is_remembered_for_30_days_from_the_door() {
    let event = Event::with_tickets(100);
    event.buyer_of(1);
    event.tickets.mark_used(&1);
    let kept = event
        .e
        .as_contract(&event.id, || event.e.storage().persistent().get_ttl(&DataKey::TicketUsed(1)));
    assert_eq!(kept, THIRTY_DAYS);
}
