// Fictional agreements. The visitor's selections never leave their browser.
// Generate both sides of each change with the same arithmetic as a real revision.
import { consent, freezeDoc, previewDoc, type Doc, type DocInput, type StepPayment } from "@yesdoc/core";
import { agreementCardHTML, agreementView, type AgreementView } from "./agreement-view.ts";
import { TOUR_CODE } from "./tour.ts";
import { examples } from "./examples.ts";

const date = "2026-12-11";
const { doc } = examples(date).find((example) => example.slug === "photography-booking")!;
const { items } = doc.parts.find((part) => part.kind === "lines")!;
function wording(id: string) {
  const part = doc.parts.find((p) => p.id === id);
  if (!part || !("text" in part)) throw Error("Missing photography terms");
  return part.text;
}

// Fictional “Erin M” lettering shared by the preview and the sealed demo.
export const fenceMark = [
  [[360,95],[367,75],[364,57],[346,48],[316,47],[277,55],[243,70],[217,89],[207,109],[215,126],[246,136],[277,134],[287,126],[265,126],[225,137],[186,156],[162,180],[154,204],[162,221],[191,230],[228,225],[272,207],[310,185],[338,157]],
  [[316,205],[341,166],[354,136],[348,130],[338,149],[353,154],[383,144],[386,151],[368,179],[363,195],[375,199],[406,176],[430,151],[416,178],[410,196],[421,199],[452,174],[477,149],[452,199],[481,167],[511,146],[519,148],[505,175],[500,193],[508,198],[527,194],[568,166]],
  [[445,117],[451,110],[447,115]],
  [[534,219],[577,146],[629,69],[660,46],[645,107],[612,195],[675,119],[728,64],[761,47],[736,91],[705,145],[690,179],[695,197],[729,197],[775,185],[847,153]],
];
const cases = [
  {
    label: "Home repair",
    title: "Backyard fence replacement",
    client: "Erin McLeod",
    signer: "Erin McLeod",
    request: "Quote Erin $3,200 for 80 feet of treated pine fence or $4,600 for cedar, with an optional $350 gate and 25% down.",
    company: "Dale’s Decks & Fences",
    sender: "Dale Kostiuk",
    job: "contractor",
    reply: "Here’s the quote for Erin. She can pick the wood and add a gate before she signs.",
    review: "Dale’s quote includes removal of the old fence. The 36-inch gate is too narrow for your 42-inch mower. I’d ask for 48 inches.",
    stage: "#183d34",
    accent: "#226454",
    mark: fenceMark.map(stroke => "M" + stroke.map(point => point.join(" ")).join(" ")),
    lines: [
      ["Pressure-treated pine · 80 ft", 3200],
      ["Western red cedar · 80 ft", 4600],
      ["Matching gate · 36 inches", 350],
    ],
    pct: 25,
    due: "2027-05-14",
    terms: "Removal and disposal of the old fence are included. Staining is quoted separately.",
    ack: "I understand that staining is extra.",
    change: "Haul away the old shed",
    extra: "shed removal",
    price: 500,
    note: [
      "Disposal and gate size",
      "Dale includes disposal. K&L quoted $2,950 for pine plus $450 for hauling. That puts K&L $200 higher.",
      "Your mower needs 42 inches of clearance. Both quotes offer a 36-inch gate. Ask Dale for a wider opening before signing.",
    ],
    quotes: [
      ["Dale’s Decks & Fences", "Pine, including removal", "$3,200"],
      ["K&L Contracting", "Pine plus $450 for removal", "$2,950"],
    ],
  },
  {
    label: "Web design",
    title: "Website proposal",
    client: "Pat’s Lunch Counter",
    signer: "Pat Dwyer",
    request: "Quote Pat’s Lunch Counter $1,800 for a one-page site or $4,200 for five pages, plus $750 if I write the copy, with half up front.",
    company: "Nikki Tran Design",
    sender: "Nikki Tran",
    job: "designer",
    reply: "Pat can choose the size of the site and add copywriting separately.",
    review: "You change the menu every Friday. Only the five-page option says you can edit it yourself.",
    stage: "#3a2b55",
    accent: "#624495",
    mark: [
      "M415 58 L287 239",
      "M265 132 C256 54 502 -5 481 86 Q465 143 357 153",
      "M492 162 C455 123 378 253 447 201 L499 149 Q444 240 527 180 Q578 105 607 75 Q457 284 621 167",
      "M498 138 L631 121",
      "M774 63 Q715 112 641 216",
      "M607 130 C617 26 907 -8 811 144 C759 229 548 249 626 192 Q666 166 720 207 Q755 239 874 183",
    ],
    lines: [
      ["Landing page with menu and hours", 1800],
      ["Five pages with an editable menu", 4200],
      ["Copywriting", 750],
    ],
    pct: 50,
    due: "2027-04-30",
    terms: "Two rounds of revisions are included. Further changes cost $100 per hour with prior approval.",
    ack: "I understand the revision allowance.",
    change: "Add a catering enquiry form",
    extra: "a catering enquiry form",
    price: 350,
    note: [
      "Weekly menu updates",
      "You change the menu every Friday. With Nikki’s five-page site, your staff can make those edits.",
      "109 Street Web charges $50 per update on a $3,600 site. After 12 Fridays, the two sites cost the same.",
    ],
    quotes: [
      ["Nikki Tran Design", "Five pages, staff can edit", "$4,200"],
      ["109 Street Web", "Five pages, $50 per edit", "$3,600"],
    ],
  },
  {
    label: "Photography",
    title: "Wedding photography · June 12, 2027",
    client: "Erin Walsh & Mitch Bell",
    signer: "Erin Walsh",
    request:
      "Offer Erin and Mitch four hours of wedding photography for $2,200 or eight for $3,800, with an optional $600 second photographer and 30% to hold the date.",
    company: "Photos by Jacquie",
    sender: "Jacquie Roy",
    job: "photographer",
    reply: "I’ve made the second photographer optional on either package.",
    review: "Your first dance is at 8:30. Jacquie’s eight-hour package covers it. The four-hour option ends after portraits.",
    stage: "#1c2233",
    accent: "#2a3fd1",
    mark: [
      "M339 100 C435 -2 208 56 317 133 C179 124 130 285 325 187 L369 143 Q339 174 408 152 Q345 263 468 149 Q396 261 522 143 L479 208 Q597 91 541 182 Q521 223 605 168",
      "M489 109 L495 102",
      "M545 99 C662 -13 644 58 594 220 L737 72 Q647 299 785 147 Q884 25 843 54 Q816 71 853 83",
    ],
    lines: items.filter((i) => ["pkg-half", "pkg-full", "second"].includes(i.id)).map((i) => [i.text, i.unitCents / 100] as [string, number]),
    pct: 30,
    due: "2027-05-29",
    terms: wording("cancel"),
    ack: wording("ack-cancel"),
    change: "Add an engagement session",
    extra: "an engagement session",
    price: 450,
    note: [
      "Your first dance at 8:30",
      "Jacquie’s full day covers it. Steph wraps up at 8 pm. The extra hour brings Steph’s price to $3,950, or $150 more than Jacquie’s.",
      "For two photographers until 9 pm, the Carters charge $300 less than Jacquie.",
    ],
    quotes: [
      ["Photos by Jacquie", "1 photographer until 9 pm · Second photographer +$600", "$3,800"],
      ["Steph Nolan", "1 photographer until 8 pm · Extra hour +$550", "$3,400"],
      ["The Carters", "2 photographers until 9 pm", "$4,100"],
    ],
  },
  {
    label: "Real estate",
    title: "Listing proposal · 27 Birch Crescent",
    client: "Priya & Sam Okafor",
    signer: "Priya Okafor",
    request: "Offer Priya and Sam a flat-fee listing for $3,900, or $5,900 with staging, plus $450 for drone photos, with 20% on signing.",
    company: "Northgate Realty",
    sender: "Chris Delaney",
    job: "realtor",
    reply: "I’ve separated the two listing packages and made the drone footage optional.",
    review: "You owe the fee as soon as the listing goes live, even if the house never sells. Either side can end the listing with 14 days’ written notice.",
    stage: "#3b2a20",
    accent: "#9a4f24",
    mark: [
      "M300 210 L352 62 C452 10 470 128 340 134",
      "M392 150 Q416 112 452 116 M420 198 Q436 150 460 140 Q492 132 480 160 L470 196",
      "M520 128 L528 122 M516 200 L540 146",
      "M572 150 Q620 120 610 170 Q600 214 648 168 Q690 120 700 96 Q676 198 722 172 Q770 140 812 150",
    ],
    lines: [
      ["Flat-fee listing with photos and showings", 3900],
      ["Flat-fee listing with full staging", 5900],
      ["Drone photos and video tour", 450],
    ],
    pct: 20,
    due: "2027-04-30",
    terms: "The fee is owed once the listing goes live, whether or not the home sells. Either side can end the listing with 14 days’ written notice.",
    ack: "I understand the fee is owed once the listing goes live.",
    change: "Add a second open house weekend",
    extra: "a second open house",
    price: 300,
    note: [
      "Flat fee or commission",
      "On a $450,000 sale, Prairie Homes’ 2.5% commission comes to $11,250. Chris’s staged listing is $5,350 less.",
      "Chris is paid once the listing goes live, even if the house doesn’t sell. Prairie Homes is paid only on a sale. Ask Chris what happens if you pull the listing.",
    ],
    quotes: [
      ["Northgate Realty", "Flat fee with staging", "$5,900"],
      ["Prairie Homes Realty", "2.5% commission on $450,000", "$11,250"],
    ],
  },
];

type Example = (typeof cases)[number];
const slugs = ["fence", "web", "photo", "listing"];
function documentFor({ lines, terms, ack, company, title, client, pct, due, signer }: Example, index: number, wideGate = false): Doc {
  // Dale's answer is a different quote, with its own price and payment schedule.
  const scope = wideGate && slugs[index] === "fence" ? [...lines.slice(0, 2), ["Matching gate · 48 inches", 450]] : lines;
  return {
    yesdoc: 1,
    date,
    id: "tour-example-" + index,
    currency: "CAD",
    title,
    from: { name: company, email: "office@example.test" },
    to: { name: client },
    signers: [{ id: "s1", name: signer, email: "client@example.test" }],
    parts: [
      {
        kind: "lines",
        id: "scope",
        items: scope.map(([text, amount], i) => ({
          text: String(text),
          qty: 1,
          unitCents: Number(amount) * 100,
          ...(i === 2
            ? { id: "extra", kind: "optional" as const }
            : { id: i ? "plus" : "base", kind: "choice" as const, group: "Scope", on: i === 1 }),
        })),
      },
      {
        kind: "schedule",
        id: "payments",
        title: "Payment schedule",
        steps: [
          { id: "deposit", text: "Deposit", percent: pct * 100, due: { afterSigning: 0 } },
          { id: "balance", text: "Balance", rest: true, due: { date: due } },
        ],
      },
      { kind: "notice", id: "terms", text: terms },
      { kind: "acknowledge", id: "ack-terms", text: ack },
    ],
  };
}
export function sampleForSelf(slug: string, today: string, picks?: string | null): DocInput | undefined {
  const i = slugs.indexOf(slug);
  if (!cases[i]) return;
  const selected = /^(base|plus)([01])(wide)?$/.exec(picks ?? "");
  const { id, ...sample } = documentFor(cases[i], i, Boolean(selected?.[3]));
  if (selected) {
    const scope = sample.parts.find((p) => p.kind === "lines")!;
    for (const line of scope.items) line.on = line.id === "extra" ? selected[2] === "1" : selected[1] === line.id;
  }
  return { ...sample, date: today };
}

function buildExample(example: Example, index: number) {
  const { lines, terms, ack, ...info } = example;
  const { company, title, pct, due, change, price, stage, accent } = info;
  const look = {
    name: company,
    stage,
    ink: stage,
    accent,
    onAccent: "#ffffff",
    paper: "#ffffff",
    title: "system-ui, sans-serif",
    onStage: "#ffffff",
    onStageSoft: "#cfdae2",
  };
  const choices: Record<string, { view: AgreementView; consent: string; amount: number; deposit: number; revised: number; remaining: number }> = {};
  for (const Scope of ["base", "plus"])
    for (const variant of slugs[index] === "fence" ? ["0", "1", "0wide", "1wide"] : ["0", "1"]) {
      const extra = variant.startsWith("1");
      const fixture = documentFor(example, index, variant.endsWith("wide"));
      const picks = { group: { Scope }, on: { extra } };
      const confirmed = { ...picks, ack: { "ack-terms": true } };
      const shown = previewDoc(fixture, picks, 1);
      const { frozen } = freezeDoc(fixture, confirmed, 1);
      const view = agreementView({
        doc: fixture,
        shown: shown.shown,
        answers: shown.answers,
        problems: shown.problems,
        todo: [],
        toTick: 1,
        sign: { rev: 1 },
        demoFill: true,
        look,
        link: "/sample",
        signUrl: "",
      });

      const changed = structuredClone(fixture);
      const paid = frozen.parts.find((part) => part.kind === "schedule")!.steps[0]!.cents!;
      changed.parts.find((part) => part.kind === "lines")!.items.push({ id: "addition", text: change, qty: 1, unitCents: price * 100 });
      const receipt: StepPayment = {
        p: 1,
        kind: "payment",
        method: "e-transfer",
        source: "recorded",
        step: "deposit",
        amountCents: paid,
        settles: paid,
        paidOn: "2026-12-12",
        at: "2026-12-12T15:00:00Z",
      };
      const { frozen: revision } = freezeDoc(
        changed,
        confirmed,
        2,
        {
          k: 1,
          since: 1,
          note: change + ".",
          changes: [change + " +$" + price],
          wasTotalCents: frozen.totalCents,
          stepPaymentCount: 1,
        },
        [receipt],
      );
      const balance = revision.parts.find((part) => part.kind === "schedule")!.steps[1]!.cents!;
      if (
        paid + balance !== revision.totalCents ||
        revision.totalCents !== frozen.totalCents + price * 100 ||
        paid !== (frozen.totalCents * pct) / 100
      )
        throw Error("Unexpected payment schedule for " + title);
      choices[Scope + variant] = {
        view,
        consent: consent(frozen),
        amount: frozen.totalCents / 100,
        deposit: paid / 100,
        revised: revision.totalCents / 100,
        remaining: balance / 100,
      };
    }
  const deadline = new Date(due + "T12:00:00Z").toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
  return { ...info, slug: slugs[index]!, deadline, choices };
}

let samples: ReturnType<typeof buildExample>[] | undefined;
export function homeExamples() {
  return { cases: (samples ??= cases.map(buildExample)), code: TOUR_CODE };
}

export function sampleCard(js: string, css: string, font: string) {
  return agreementCardHTML(js, css + "\n@font-face{font-family:Initials;src:url(data:font/woff2;base64," + font + ")}");
}
