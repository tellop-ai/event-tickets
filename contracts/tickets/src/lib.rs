//! Event tickets: numbered tickets for one event, each a unique item that a
//! wallet owns.
//!
//! A wallet buys the next numbered ticket: the price in test XLM moves from
//! the buyer to this contract. A holder gives a ticket to another wallet. At
//! the door the owner (the organizer) marks a ticket used, once only; a used
//! ticket stays with its holder and cannot be given away. The owner takes the
//! collected test XLM. A wallet never holds more than 4 tickets.
//!
//! Each ticket is a collectible (an NFT) kept by OpenZeppelin's non-fungible
//! parts (`stellar-tokens`): who holds which number, how many each wallet
//! holds and each wallet's own list. Only a ticket's holder moves it: this
//! contract leaves out OpenZeppelin's approvals, so no call moves a ticket
//! without its holder's own signature. There is no burn, no change of owner
//! and no upgrade.
#![no_std]

use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, panic_with_error, token, Address, Env, String, Vec,
};
use stellar_access::ownable::{self, OwnableError};
use stellar_macros::only_owner;
use stellar_tokens::non_fungible::{enumerable::Enumerable, Base, MAX_NAME_LEN};

#[cfg(test)]
mod test;

/// The most tickets one wallet holds, bought or given.
pub const MOST_TICKETS_PER_WALLET: u32 = 4;
/// The lowest and highest ticket price, in whole test XLM.
pub const LOWEST_PRICE: u32 = 1;
pub const HIGHEST_PRICE: u32 = 1_000;
/// The fewest and most tickets one event has.
pub const FEWEST_TICKETS: u32 = 1;
pub const MOST_TICKETS: u32 = 500;
/// The longest event name, in bytes: OpenZeppelin's own limit for a collectible's name.
pub const MOST_NAME_BYTES: u32 = MAX_NAME_LEN as u32;
/// The tickets' short name, fixed.
const SHORT_NAME: &str = "TICKET";
/// The test money's smallest units in one whole test XLM.
const UNITS_PER_XLM: i128 = 10_000_000;
/// One day of ledgers, at five seconds each (OpenZeppelin's count).
const DAY_IN_LEDGERS: u32 = 17_280;
/// How long a record stays alive after a change: 30 days.
const KEEP_ALIVE_FOR: u32 = 30 * DAY_IN_LEDGERS;
/// A change tops that lifetime up once 29 days or fewer are left.
const KEEP_ALIVE_BELOW: u32 = KEEP_ALIVE_FOR - DAY_IN_LEDGERS;

/// Every refusal of this contract's own, numbered from 900 so that none reads
/// as the test money's (1 to 15) or OpenZeppelin's (100 and up). Two refusals
/// are OpenZeppelin's: a number that no ticket has (200) and a give by a
/// wallet that does not hold the ticket (201).
#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    /// The ticket price is not from 1 to 1,000 whole test XLM.
    PriceOutOfRange = 900,
    /// The number of tickets is not from 1 to 500.
    TicketCountOutOfRange = 901,
    /// The event's name is empty or longer than 40 bytes.
    EventNameLength = 902,
    /// The owner cannot be this contract: it could never sign at the door.
    OwnerIsContract = 903,
    /// The test money's contract cannot be this contract.
    MoneyIsContract = 904,
    /// Every ticket is sold.
    SoldOut = 905,
    /// The wallet already holds 4 tickets.
    WalletHasMost = 906,
    /// The buyer has less test XLM than the ticket price.
    NotEnoughTestMoney = 907,
    /// The ticket is used: it cannot be used again or given away.
    TicketAlreadyUsed = 908,
    /// A ticket given to this contract could never move again.
    TicketToContract = 909,
    /// No test XLM is waiting for the owner.
    NothingToTake = 910,
    /// The owner cannot be the test money's contract: no wallet could sign as the owner, and the collected test XLM would stay here for ever.
    OwnerIsMoneyContract = 911,
}

// Each key carries the app's own word, so none is one of OpenZeppelin's, which
// keeps the owner (`Owner`), the names (`Metadata`), each ticket's holder
// (`Owner(number)`), each wallet's count (`Balance`) and each wallet's list
// (`OwnerTokens`, `OwnerTokensIndex`).
#[contracttype]
#[derive(Clone)]
enum DataKey {
    /// The test money's contract.
    TicketMoney,
    /// One ticket's price, in the test money's smallest units.
    TicketPrice,
    /// How many tickets the event has.
    TicketCount,
    /// How many tickets are sold: the last ticket's number.
    TicketsSold,
    /// How many tickets are used.
    TicketsUsed,
    /// The test XLM collected and not yet taken by the owner, in smallest units.
    TicketMoneyWaiting,
    /// Written once the ticket with this number is used.
    TicketUsed(u32),
}

/// The event, as the page shows it.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct EventInfo {
    pub event_name: String,
    /// The organizer's wallet: the only one that marks tickets used and takes the money.
    pub owner: Address,
    pub money_contract: Address,
    /// One ticket's price, in the test money's smallest units (10,000,000 in one test XLM).
    pub ticket_price: i128,
    pub ticket_count: u32,
    pub tickets_sold: u32,
    pub tickets_used: u32,
    /// The test XLM collected and not yet taken by the owner, in smallest units.
    pub money_waiting: i128,
    pub most_per_wallet: u32,
}

/// One ticket: its number (from 1), the wallet that holds it and whether it is used.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct TicketInfo {
    pub number: u32,
    pub holder: Address,
    pub used: bool,
}

/// A ticket was marked used at the door.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct TicketMarkedUsed {
    #[topic]
    pub number: u32,
    pub holder: Address,
}

#[contract]
pub struct Tickets;

#[contractimpl]
impl Tickets {
    /// Runs once, when the contract is published: checks and stores the owner, the test money's contract, the price in whole test XLM, the number of tickets and the event's name.
    pub fn __constructor(
        e: &Env,
        owner: Address,
        money_contract: Address,
        ticket_price: u32,
        ticket_count: u32,
        event_name: String,
    ) {
        if !(LOWEST_PRICE..=HIGHEST_PRICE).contains(&ticket_price) {
            panic_with_error!(e, Error::PriceOutOfRange);
        }
        if !(FEWEST_TICKETS..=MOST_TICKETS).contains(&ticket_count) {
            panic_with_error!(e, Error::TicketCountOutOfRange);
        }
        if event_name.is_empty() || event_name.len() > MOST_NAME_BYTES {
            panic_with_error!(e, Error::EventNameLength);
        }
        if owner == e.current_contract_address() {
            panic_with_error!(e, Error::OwnerIsContract);
        }
        if money_contract == e.current_contract_address() {
            panic_with_error!(e, Error::MoneyIsContract);
        }
        // The same address pasted into both values: nobody could sign at the door or take the money.
        if owner == money_contract {
            panic_with_error!(e, Error::OwnerIsMoneyContract);
        }
        ownable::set_owner(e, &owner);
        // No address for pictures: a ticket is its number, its holder and its state.
        Base::set_metadata(e, String::from_str(e, ""), event_name, String::from_str(e, SHORT_NAME));
        e.storage().instance().set(&DataKey::TicketMoney, &money_contract);
        e.storage().instance().set(&DataKey::TicketPrice, &(ticket_price as i128 * UNITS_PER_XLM));
        e.storage().instance().set(&DataKey::TicketCount, &ticket_count);
        keep_alive(e);
    }

    /// The buyer only, signing this call: pays the ticket price in test XLM to this contract and gets the next numbered ticket, at most 4 in one wallet.
    pub fn buy(e: &Env, buyer: Address) -> Result<u32, Error> {
        buyer.require_auth();
        let sold = tickets_sold(e);
        if sold >= ticket_count(e) {
            return Err(Error::SoldOut);
        }
        if Base::balance(e, &buyer) >= MOST_TICKETS_PER_WALLET {
            return Err(Error::WalletHasMost);
        }
        let price = ticket_price(e);
        let money = token::TokenClient::new(e, &money_contract(e));
        if money.balance(&buyer) < price {
            return Err(Error::NotEnoughTestMoney);
        }
        money.transfer(&buyer, e.current_contract_address(), &price);

        // Numbers count up from 1, so the next number is new: nobody holds it yet.
        let number = sold + 1;
        Base::mint(e, &buyer, number);
        Enumerable::add_to_owner_enumeration(e, &buyer, number);
        e.storage().instance().set(&DataKey::TicketsSold, &number);
        e.storage().instance().set(&DataKey::TicketMoneyWaiting, &(money_waiting(e) + price));
        keep_alive(e);
        Ok(number)
    }

    /// The holder only, signing this call: gives a ticket that is not used to another wallet, which then holds at most 4.
    pub fn transfer(e: &Env, from: Address, to: Address, token_id: u32) -> Result<(), Error> {
        if is_used(e, token_id) {
            return Err(Error::TicketAlreadyUsed);
        }
        if to == e.current_contract_address() {
            return Err(Error::TicketToContract);
        }
        if to != from && Base::balance(e, &to) >= MOST_TICKETS_PER_WALLET {
            return Err(Error::WalletHasMost);
        }
        // OpenZeppelin asks `from` to sign, refuses a number that no ticket has
        // (200) and a `from` that does not hold the ticket (201), moves the
        // ticket between the two wallets' lists and reports a `transfer` event.
        Enumerable::transfer(e, &from, &to, token_id);
        keep_alive(e);
        Ok(())
    }

    /// The owner only, signing this call: marks the ticket with this number as used at the door, once only.
    #[only_owner]
    pub fn mark_used(e: &Env, number: u32) -> Result<(), Error> {
        // OpenZeppelin refuses a number that no ticket has (200).
        let holder = Base::owner_of(e, number);
        if is_used(e, number) {
            return Err(Error::TicketAlreadyUsed);
        }
        let used = DataKey::TicketUsed(number);
        e.storage().persistent().set(&used, &true);
        e.storage().persistent().extend_ttl(&used, KEEP_ALIVE_BELOW, KEEP_ALIVE_FOR);
        e.storage().instance().set(&DataKey::TicketsUsed, &(tickets_used(e) + 1));
        keep_alive(e);
        TicketMarkedUsed { number, holder }.publish(e);
        Ok(())
    }

    /// The owner only, signing this call: sends all the test XLM collected from tickets to the owner's wallet.
    #[only_owner]
    pub fn take_money(e: &Env) -> Result<i128, Error> {
        let waiting = money_waiting(e);
        if waiting == 0 {
            return Err(Error::NothingToTake);
        }
        e.storage().instance().set(&DataKey::TicketMoneyWaiting, &0_i128);
        token::TokenClient::new(e, &money_contract(e)).transfer(&e.current_contract_address(), owner(e), &waiting);
        keep_alive(e);
        Ok(waiting)
    }

    /// Anyone: the event's name, its owner, the ticket price, how many tickets there are, how many are sold and used, and the test XLM waiting for the owner.
    pub fn event_info(e: &Env) -> EventInfo {
        EventInfo {
            event_name: Base::name(e),
            owner: owner(e),
            money_contract: money_contract(e),
            ticket_price: ticket_price(e),
            ticket_count: ticket_count(e),
            tickets_sold: tickets_sold(e),
            tickets_used: tickets_used(e),
            money_waiting: money_waiting(e),
            most_per_wallet: MOST_TICKETS_PER_WALLET,
        }
    }

    /// Anyone: the tickets that `holder` has, at most 4, each with its number and whether it is used.
    pub fn tickets_of(e: &Env, holder: Address) -> Vec<TicketInfo> {
        let mut tickets = Vec::new(e);
        for place in 0..Base::balance(e, &holder) {
            let number = Enumerable::get_owner_token_id(e, &holder, place);
            tickets.push_back(TicketInfo { number, holder: holder.clone(), used: is_used(e, number) });
        }
        tickets
    }

    /// Anyone: the wallet that holds the ticket with this number, and whether the ticket is used.
    pub fn ticket(e: &Env, number: u32) -> TicketInfo {
        // OpenZeppelin refuses a number that no ticket has (200).
        TicketInfo { number, holder: Base::owner_of(e, number), used: is_used(e, number) }
    }

    /// Anyone: the wallet that holds the ticket with this number, under the name other apps ask a collectible by.
    pub fn owner_of(e: &Env, token_id: u32) -> Address {
        Base::owner_of(e, token_id)
    }

    /// Anyone: how many tickets `account` holds.
    pub fn balance(e: &Env, account: Address) -> u32 {
        Base::balance(e, &account)
    }

    /// Anyone: the event's name.
    pub fn name(e: &Env) -> String {
        Base::name(e)
    }

    /// Anyone: the tickets' short name.
    pub fn symbol(e: &Env) -> String {
        Base::symbol(e)
    }
}

fn owner(e: &Env) -> Address {
    ownable::get_owner(e).unwrap_or_else(|| panic_with_error!(e, OwnableError::OwnerNotSet))
}

fn money_contract(e: &Env) -> Address {
    e.storage().instance().get(&DataKey::TicketMoney).unwrap()
}

fn ticket_price(e: &Env) -> i128 {
    e.storage().instance().get(&DataKey::TicketPrice).unwrap()
}

fn ticket_count(e: &Env) -> u32 {
    e.storage().instance().get(&DataKey::TicketCount).unwrap()
}

fn tickets_sold(e: &Env) -> u32 {
    e.storage().instance().get(&DataKey::TicketsSold).unwrap_or(0)
}

fn tickets_used(e: &Env) -> u32 {
    e.storage().instance().get(&DataKey::TicketsUsed).unwrap_or(0)
}

fn money_waiting(e: &Env) -> i128 {
    e.storage().instance().get(&DataKey::TicketMoneyWaiting).unwrap_or(0)
}

fn is_used(e: &Env, number: u32) -> bool {
    e.storage().persistent().has(&DataKey::TicketUsed(number))
}

/// Tops up the contract's own record (the owner, the event and the counts) to 30 days.
fn keep_alive(e: &Env) {
    e.storage().instance().extend_ttl(KEEP_ALIVE_BELOW, KEEP_ALIVE_FOR);
}
