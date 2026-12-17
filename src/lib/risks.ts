/**
 * The risk register's starting risks (doc §2.16 Risks, the president 2026-12-17: "mapping out all
 * potential risks … COVID … a big hotel breaks their agreement … clients don't pay … natural
 * disasters"). Each is scored likelihood × impact on 1–5; the board changes the scores, owner and
 * controls on the Risks tab, which keeps its own copy (a `Risk` row with the same key).
 */

export const riskCategories = ["Event", "Health & safety", "Suppliers", "Clients", "Money", "Legal & compliance", "Operations", "Reputation"] as const;

export const likelihoodLabels = ["", "Rare", "Unlikely", "Possible", "Likely", "Almost certain"] as const;
export const impactLabels = ["", "Minor", "Moderate", "Serious", "Major", "Severe"] as const;

/** 1–4 low, 5–9 medium, 10–14 high, 15–25 critical — the usual 5×5 bands. */
export const riskBand = (score: number) => (score >= 15 ? "critical" : score >= 10 ? "high" : score >= 5 ? "medium" : "low");
export const bandLabels = { critical: "Critical", high: "High", medium: "Medium", low: "Low" } as const;
export const bandStyles = {
  critical: "bg-[#fde8ec] text-[#a3243d]",
  high: "bg-[#fff0e0] text-[#b4530a]",
  medium: "bg-[#fff8d6] text-[#8a6a00]",
  low: "bg-[#e3f8ee] text-[#0a7a47]",
} as const;
/** The heat map's squares, by band. */
export const bandFill = { critical: "#f8c9d3", high: "#fcdcb8", medium: "#fdf0b0", low: "#c9eedb" } as const;

/** Which scenario on the tab shows what the risk would cost in money. */
export type RiskScenario = "client" | "supplier" | "event";

export type StarterRisk = {
  key: string;
  title: string;
  category: (typeof riskCategories)[number];
  description: string;
  likelihood: number;
  impact: number;
  owner?: string;
  controls: string;
  legal: string;
  scenario?: RiskScenario;
};

export const starterRisks: StarterRisk[] = [
  {
    key: "pandemic",
    title: "Pandemic or public-health restrictions",
    category: "Health & safety",
    description:
      "A COVID-like outbreak: borders close, quarantines, caps on crowds or the event behind closed doors. Clients cancel or cut their teams. Tokyo 2020 was postponed a year, then held without foreign spectators.",
    likelihood: 2,
    impact: 5,
    controls:
      "Name pandemics, epidemics and government health orders in force majeure in every agreement, on both sides. Say what happens with each payment: refund, credit or carried to new dates. Keep deposits we pay hotels at or below what clients have paid us.",
    legal:
      "Without the word “pandemic” in the clause, it comes down to the law of the contract. Swiss law (art. 119 CO) lets a party off when performing has become impossible through no fault of theirs. California (Civil Code §1511) and Brazil (Civil Code art. 393) have similar rules. Many hotels argued in 2020 that the rooms could still be provided. Most event-cancellation insurance has excluded communicable disease since 2020.",
    scenario: "event",
  },
  {
    key: "event-cancelled",
    title: "Event cancelled",
    category: "Event",
    description:
      "The organiser calls the event off entirely. Clients have no reason to come; hotels still have rooms to sell.",
    likelihood: 1,
    impact: 5,
    controls:
      "A clause in every client and hotel agreement: if the event is cancelled, each side gets back what it paid, less agreed costs. Our deposits to hotels follow what clients have paid us. Ask whether event-cancellation insurance is worth its price for the biggest contracts.",
    legal:
      "A cancelled event usually leaves the hotel able to provide the room, so impossibility does not apply. The remaining argument is frustration of purpose, which courts accept rarely. Without an event-cancellation clause, we can be held to the hotel while clients walk away. See “If an event is cancelled” below.",
    scenario: "event",
  },
  {
    key: "event-postponed",
    title: "Event postponed or moved",
    category: "Event",
    description:
      "New dates or a new city. Tokyo 2020 moved a year. Qatar 2022 moved from summer to November and December for the heat, years ahead. The rooms we hold are for the wrong nights.",
    likelihood: 2,
    impact: 4,
    controls:
      "Agreements roll to the new dates at the same rates, or end with refunds if either side cannot. Check the rooming list and dates again when an organiser changes its calendar.",
    legal:
      "Postponing is not the same as cancelling: a force majeure clause that only covers cancellation may not apply. Write both into every agreement.",
    scenario: "event",
  },
  {
    key: "hotel-default",
    title: "A hotel does not honour its agreement",
    category: "Suppliers",
    description:
      "A hotel releases our rooms, sells them again at event prices, turns guests away on arrival or is closed for works. Our clients have nowhere to stay.",
    likelihood: 3,
    impact: 4,
    controls:
      "Signed agreements with relocation at the hotel's cost: a room of the same standard nearby, transport and any difference in price. Pay in stages, never everything up front. Keep backup properties listed for every event. Confirm the rooms again 90, 30 and 7 days before.",
    legal:
      "We remain responsible to our client for the rooms we sold. Our claim against the hotel is for the extra cost and damages, but only if the agreement allows it and does not cap it. See “If we lose a hotel” below.",
    scenario: "supplier",
  },
  {
    key: "hotel-withdraws",
    title: "Hotels pull out or raise prices because of local costs",
    category: "Suppliers",
    description:
      "A new law makes a hotel's costs jump and it tries to leave or reprice its blocks. In 2025 at least eight Los Angeles hotels told LA28 they would withdraw over the city's $30 hotel wage, which is planned before the Games; the City Council later voted to look at delaying it.",
    likelihood: 3,
    impact: 3,
    controls:
      "Fixed rates in signed agreements, with no clause that passes on new taxes or wages unless we agreed it. Follow the wage decision. Keep backup hotels.",
    legal:
      "Under California law, higher costs for one party do not excuse it. Courts rejected that argument in the COVID lease cases. A signed rate holds unless the agreement has a price-change clause.",
    scenario: "supplier",
  },
  {
    key: "hotel-insolvency",
    title: "A hotel or landlord goes bankrupt, or is sold",
    category: "Suppliers",
    description:
      "The money we paid in advance becomes a claim in a bankruptcy. A new owner or brand may not honour the block.",
    likelihood: 2,
    impact: 4,
    controls:
      "Check the owner and how sound they are before large deposits. Write in that the agreement binds a buyer. Smaller deposits closer to the event. Escrow or a bank guarantee where the sums are large.",
    legal:
      "In a bankruptcy we are an unsecured creditor. The agreement should say it passes to a new owner or operator.",
    scenario: "supplier",
  },
  {
    key: "client-nonpayment",
    title: "A client does not pay, or pays late",
    category: "Clients",
    description:
      "A client misses a payment or disputes the invoice, while we still owe the hotel for their rooms.",
    likelihood: 3,
    impact: 4,
    controls:
      "Client payments due before our payments to hotels for the same rooms. The right to release the rooms if they have not paid by a set date. Company details and a signatory checked before signing. Credit insurance or a guarantee for large accounts.",
    legal:
      "The agreement should give us the right to release rooms and keep what was paid, and charge late interest. Swiss law sets 5% a year when nothing is agreed (art. 104 CO). See “If we lose a client” below.",
    scenario: "client",
  },
  {
    key: "client-cancels",
    title: "A client cancels or cuts rooms beyond what the hotel lets us cut",
    category: "Clients",
    description:
      "The client's cancellation terms are looser than ours with the hotel. We keep paying for rooms nobody will use.",
    likelihood: 3,
    impact: 4,
    controls:
      "Back-to-back terms: a client's deadlines and fees at least as strict as the hotel's for the same rooms. The Cancellations board shows both sides together.",
    legal:
      "Each agreement stands on its own. A client's right to cancel does not give us the same right with the hotel.",
    scenario: "client",
  },
  {
    key: "unsold-stock",
    title: "Rooms bought and not sold",
    category: "Money",
    description:
      "Demand is below what we expected, or comes late. We pay for empty rooms after the hotel's last cancellation date.",
    likelihood: 3,
    impact: 3,
    controls:
      "Buy in stages, matched to signed demand. Use options and cancellation dates before committing. Watch the idle cost on the Overview tab.",
    legal:
      "Attrition and cancellation terms in each hotel agreement decide what can still be returned and when. In Qatar 2022, organisers released several thousand unsold rooms in October. Doha hotel prices then fell about a third, and rooms were still empty during the group stage.",
  },
  {
    key: "natural-disaster",
    title: "Natural disaster",
    category: "Health & safety",
    description:
      "An earthquake, wildfire, flood, hurricane or extreme heat closes hotels or the event. Los Angeles had major wildfires in January 2025. Qatar 2022 moved to winter for the heat.",
    likelihood: 2,
    impact: 5,
    controls:
      "Force majeure that names natural disasters, on both sides. Backup properties in a different area. A plan for guests' safety and communication on the day.",
    legal:
      "Natural disasters are usually force majeure, but only if performing is truly prevented. A hotel that is still standing may still have to provide the rooms.",
    scenario: "event",
  },
  {
    key: "regulation",
    title: "New rules on housing, short lets or prices",
    category: "Legal & compliance",
    description:
      "A city limits short-term rentals or apartment use, caps prices, or a host government takes control of accommodation. In Qatar 2022 the Qatar Accommodation Agency sold almost all rooms and rates were reportedly capped. Santa Monica bans unhosted stays under 30 days. Los Angeles allows home-sharing only in the host's main home, up to 120 days a year.",
    likelihood: 3,
    impact: 3,
    controls:
      "Follow the local rules for every apartment we use. Talk to city and tourism officials early (Partners tab). Prefer hotels where the rules are uncertain.",
    legal:
      "If a rule makes the stay unlawful, the agreement can end as impossible. Our client agreement must say so too. An apartment that breaks local rules can be fined or closed by the city, even with a signed agreement.",
  },
  {
    key: "security",
    title: "Terrorism, unrest or war",
    category: "Health & safety",
    description:
      "An attack, riots, strikes or conflict make travel unsafe, stop the event or keep a country's team away.",
    likelihood: 1,
    impact: 5,
    controls: "Force majeure naming terrorism, civil unrest and strikes. Know where every guest is staying. Follow the organiser's security advice.",
    legal: "Strikes by the hotel's own staff are often not force majeure for the hotel. Check the wording.",
    scenario: "event",
  },
  {
    key: "travel",
    title: "Visa or travel restrictions",
    category: "Legal & compliance",
    description:
      "Guests cannot get visas or are refused entry. Travel bans or diplomatic rows keep a delegation away.",
    likelihood: 2,
    impact: 3,
    controls: "Remind clients early about visas. Allow name changes in hotel agreements. Clients carry the risk of their own guests' entry.",
    legal: "A guest refused entry is the client's risk unless the agreement says otherwise. Write it in.",
  },
  {
    key: "currency",
    title: "Currency moves",
    category: "Money",
    description:
      "We buy in one currency and sell in another, for example Brazilian reals for the 2027 Women's World Cup. A swing eats the margin.",
    likelihood: 3,
    impact: 2,
    controls:
      "Sell in the currency we buy in where possible. Each contract's rate is locked on the day it is signed. Look at hedging for large sums.",
    legal: "",
  },
  {
    key: "cash-flow",
    title: "Paying hotels before clients pay us",
    category: "Money",
    description: "Deposits to hotels fall due before clients' payments come in, and the company carries the gap.",
    likelihood: 3,
    impact: 4,
    controls: "Plan payments by event. Client deposits due at signing. Compare the Payments sheet's money in and money out every month.",
    legal: "",
  },
  {
    key: "concentration",
    title: "Too much with one hotel or one client",
    category: "Money",
    description: "If one client or one property is a large share of an event, losing it alone can wipe out the event's margin.",
    likelihood: 3,
    impact: 3,
    controls: "Watch each client's and property's share in the scenarios below. Spread large accounts over several properties.",
    legal: "",
    scenario: "client",
  },
  {
    key: "data",
    title: "Guest data leak",
    category: "Legal & compliance",
    description: "Rooming lists hold names, passport details and travel dates. A leak, or a list sent to the wrong person.",
    likelihood: 2,
    impact: 3,
    controls:
      "Rooming lists kept in the system, not by email. Access by role. Share with hotels only what they need. Data processing terms with clients.",
    legal:
      "European clients' guest data falls under the GDPR. As a Swiss company we also answer to the Swiss data protection act (FADP). California residents' data falls under the CCPA.",
  },
  {
    key: "fraud",
    title: "Payment fraud",
    category: "Operations",
    description: "An email with changed bank details from a hotel or a supplier who has been hacked, and a payment goes to a fraudster.",
    likelihood: 2,
    impact: 3,
    controls: "Confirm any new bank details by phone with a known contact. Two people approve large payments.",
    legal: "Money sent to the wrong account is hard to recover. Banks rarely repay it.",
  },
  {
    key: "reputation",
    title: "A supplier's conduct reflects on us",
    category: "Reputation",
    description:
      "A supplier's workers' conditions, a safety failure, or an unhappy delegation in the press. Qatar 2022 brought heavy attention to migrant workers' treatment.",
    likelihood: 2,
    impact: 3,
    controls: "Inspect apartments before arrival. Choose suppliers with care. Ask for a code of conduct from large suppliers. Handle complaints quickly.",
    legal: "Check clients and suppliers against sanctions lists before signing, especially governments and state broadcasters.",
  },
  {
    key: "key-person",
    title: "Key people and know-how",
    category: "Operations",
    description: "Relationships with hotels and clients sit with a few people. Illness or a departure in the weeks before an event.",
    likelihood: 2,
    impact: 3,
    controls: "Everything in the system: contracts, payments, rooming lists and conversations. Every client and every hotel has a second person who knows them.",
    legal: "",
  },
];

/** What the law and past events teach (the president 2026-12-17: "check the legal side … Qatar … COVID"). Not legal advice. */
export const riskLessons: { title: string; points: string[] }[] = [
  {
    title: "Qatar 2022: what happened to accommodation",
    points: [
      "Dates moved: FIFA moved the World Cup to November and December in 2015, seven years ahead, because of summer heat. Agreements tied to fixed dates needed a clause for new dates.",
      "The state controlled supply: the Qatar Accommodation Agency sold almost all rooms, organisers blocked most hotels for teams, FIFA, sponsors and media, and rates were reportedly capped. Independent agencies had little room to buy.",
      "Entry depended on accommodation: fans needed a match ticket and a booked room to get a Hayya card, the only way into the country.",
      "Late releases: several thousand blocked rooms were released in October 2022. Doha hotel prices fell about a third, and rooms were still empty during the group stage. Holding stock late is expensive.",
      "Rules changed at the last minute: beer was banned at stadiums two days before kick-off.",
      "Reputation: Amnesty reported forced labour among security guards, including at international hotels. Checking suppliers protects our name.",
      "Qatari law: obligations end by law when performing becomes impossible through an outside cause (Civil Code art. 188). If performing is still possible but would cause grave loss, a judge may rebalance the contract (art. 171(2)); some lawyers say this cannot be excluded by contract.",
    ],
  },
  {
    title: "COVID: what it taught event contracts",
    points: [
      "Tokyo 2020 was postponed by a year in March 2020, then foreign spectators were banned. Tickets were refunded, but the organisers said hotel and flight refunds were not theirs to pay.",
      "Hotels split: some waived fees because the guest was not at fault, others refused to move bookings to 2021. One US hotel asked a group for US$400,000 when holding events was illegal in its county.",
      "The words decided the cases. A clause covering events made “illegal or impossible” protected one group that cancelled. Without one, courts mostly kept parties to their contracts: in California, higher costs or a lost purpose were not enough.",
      "Since then: name pandemics, government orders and travel bans; give postponement and cancellation each their own remedy (new dates, credit or refund within so many days); relieve attrition when attendance is restricted.",
      "Insurance: event-cancellation policies now generally exclude communicable disease.",
    ],
  },
  {
    title: "Which law decides, and what it says",
    points: [
      "Switzerland (our client agreements): an obligation ends when performance becomes impossible through no fault of the party (CO art. 119). A judge rewrites a contract for changed circumstances only rarely. The contract's own terms come first.",
      "California (LA28 hotels): performance prevented by an “irresistible, superhuman cause” is excused (Civil Code §1511), unless the contract says otherwise. Higher costs are not an excuse.",
      "Brazil (2027 Women's World Cup): no liability for force majeure unless that risk was taken on expressly (Civil Code art. 393). A contract that becomes excessively burdensome through unforeseeable events can be ended (art. 478).",
      "Short lets: Santa Monica bans unhosted stays under 30 days. Los Angeles allows home-sharing only in the host's main home, up to 120 days a year.",
    ],
  },
  {
    title: "Controls the board can ask for",
    points: [
      "Back-to-back terms: force majeure, postponement, cancellation and release dates in each client agreement at least as strict as those in the hotel agreement for the same rooms, so we are never bound to a hotel while the client is let off.",
      "Pandemic, government action, and the organiser postponing or moving the event, named in every agreement, with what happens to each payment.",
      "Clients pay before we pay hotels for the same rooms. Large deposits through escrow or a bank guarantee.",
      "Insurance reviewed with a broker: event cancellation (without disease cover), credit insurance on large clients, cyber.",
      "Clients and payers checked against sanctions lists (Swiss SECO, US OFAC, EU, UN) before signing, especially governments and state broadcasters.",
      "Rooming lists handled under the Swiss data protection act, the GDPR for European guests and the CCPA in California: in the system, shared only as needed, deleted after the event.",
      "Local rules checked for every apartment, and suppliers' labour practices checked before large contracts.",
    ],
  },
];

