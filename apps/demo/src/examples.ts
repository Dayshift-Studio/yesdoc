// Example agreements, written as parts, for an agent to copy from. Each one
// shows the thing yesdoc is for: the reader settles the details on the page
// (a package, an extra, how many, which day) and signs exactly what they
// picked. Names and addresses are made up.

import type { DocInput } from "@yesdoc/core";

import { sampleDoc } from "./draft-form.ts";

export type Example = {
  /** Its name in the address: /examples/<slug>.json */
  slug: string;
  title: string;
  /** Who would send this, and what it shows. */
  about: string;
  doc: DocInput;
};

export function examples(today: string): Example[] {
  return [
    {
      slug: "design-proposal",
      title: "A freelance designer's proposal",
      about: "A designer quotes a brand identity. Shows a choice between scopes, optional add-ons, a choice of start, and a field for the client's own deadline.",
      doc: {
        yesdoc: 1,
        title: "Brand identity for Juniper Coffee",
        from: { name: "Priya Nair Design", email: "priya@example.com" },
        to: { name: "Juniper Coffee Ltd.", address: "88 Whyte Avenue" },
        date: today,
        currency: "USD",
        parts: [
          { kind: "text", id: "intro", text: "Good talking on Tuesday. Here is the work as I see it. Pick the scope that fits, add what you want, and tell me when you need it." },
          { kind: "heading", id: "h-scope", text: "Scope" },
          {
            kind: "lines",
            id: "scope",
            items: [
              { id: "scope-mark", text: "Logo and wordmark, two rounds of revisions", qty: 1, unitCents: 280000, kind: "choice", group: "Scope", on: true },
              { id: "scope-full", text: "Full identity: logo, colours, type, and a one-page guide", qty: 1, unitCents: 520000, kind: "choice", group: "Scope" },
              { id: "cups", text: "Cup and bag artwork", qty: 1, unitCents: 90000, kind: "optional" },
              { id: "social", text: "Social templates", qty: 4, unit: "templates", unitCents: 15000, kind: "optional", qtyRange: { min: 2, max: 12 } },
            ],
          },
          { kind: "heading", id: "h-timing", text: "Timing" },
          {
            kind: "choice",
            id: "start",
            ask: "When should I start?",
            options: [
              { id: "now", text: "Right away" },
              { id: "next-month", text: "At the start of next month" },
            ],
          },
          { kind: "field", id: "deadline", ask: "Is there a date you need this by?", type: "date", min: today, required: false },
          { kind: "heading", id: "h-terms", text: "Terms" },
          { kind: "text", id: "terms", text: "Half is invoiced when work starts and half on delivery. You own the final artwork once it is paid for. Further rounds of revisions are billed by the hour." },
          { kind: "acknowledge", id: "ack-rounds", text: "I understand the price covers two rounds of revisions." },
        ],
        signers: [{ id: "s1", name: "Morgan Lee", email: "morgan@example.com" }],
      },
    },
    {
      slug: "photography-booking",
      title: "A wedding photographer's booking",
      about: "A photographer books a wedding. Shows packages laid side by side with what each includes, extra hours with a range, a question that appears only when the album is picked, a payment schedule worked out from the total and the wedding date, a required notice about cancelling, and fields for the day itself.",
      doc: {
        yesdoc: 1,
        title: "Wedding photography booking",
        from: { name: "Half Light Photo", email: "hello@example.com", phone: "555-0142" },
        to: { name: "Alex and Jordan Kim" },
        date: today,
        currency: "USD",
        parts: [
          { kind: "text", id: "intro", text: "Congratulations to you both. Choose your coverage below and tell me a little about the day." },
          {
            kind: "lines",
            id: "coverage",
            title: "Coverage",
            items: [
              { id: "pkg-half", text: "Half day: ceremony and portraits, 4 hours", qty: 1, unitCents: 220000, kind: "choice", group: "Coverage", features: ["Ceremony and family portraits", "Couple's portraits", "300 edited photos"] },
              {
                id: "pkg-full",
                text: "Full day: getting ready to first dance, 8 hours",
                qty: 1,
                unitCents: 380000,
                kind: "choice",
                group: "Coverage",
                on: true,
                features: ["Getting ready, ceremony and reception", "Couple's portraits at golden hour", "700 edited photos", "Online gallery for guests"],
              },
              { id: "extra-hours", text: "Extra hours", qty: 1, unit: "hours", unitCents: 35000, kind: "optional", qtyRange: { min: 1, max: 4 } },
              { id: "second", text: "Second photographer", qty: 1, unitCents: 60000, kind: "optional" },
              { id: "album", text: "Printed album, 30 pages", qty: 1, unitCents: 75000, kind: "optional" },
            ],
          },
          {
            kind: "choice",
            id: "album-cover",
            ask: "Which cover for the album?",
            options: [
              { id: "linen", text: "Linen" },
              { id: "leather", text: "Leather" },
            ],
            when: { line: "album" },
          },
          { kind: "heading", id: "h-day", text: "Your day" },
          { kind: "field", id: "wedding-date", ask: "What is the wedding date?", type: "date", min: today },
          { kind: "field", id: "venue", ask: "Where is it?", type: "text", maxLength: 200 },
          { kind: "field", id: "guests", ask: "About how many guests?", type: "number", min: 2, max: 600, required: false },
          { kind: "heading", id: "h-terms", text: "Terms" },
          {
            kind: "schedule",
            id: "payments",
            title: "Payments and delivery",
            steps: [
              { id: "deposit", text: "Deposit, which holds the date", percent: 3000, due: { afterSigning: 0 } },
              { id: "balance", text: "Balance", rest: true, due: { field: "wedding-date", days: -14 } },
              { id: "delivery", text: "Edited photos delivered", due: { field: "wedding-date", days: 42 } },
            ],
          },
          { kind: "text", id: "terms", text: "The deposit is invoiced once you sign. Travel within 50 miles is included." },
          { kind: "notice", id: "cancel", text: "If you cancel more than 90 days before the wedding, the deposit is returned in full. Inside 90 days the deposit is kept." },
          { kind: "acknowledge", id: "ack-cancel", text: "We have read the cancellation terms." },
        ],
        signers: [{ id: "s1", name: "Alex Kim", email: "alex@example.com" }],
      },
    },
    {
      slug: "renovation-quote",
      title: "A contractor's renovation quote",
      about: "A contractor quotes a bathroom. Shows fixed lines with tax, a choice of finish, optional work, a required notice, and a start the customer picks.",
      doc: {
        yesdoc: 1,
        title: "Bathroom renovation: 41 Birch Crescent",
        from: { name: "Northside Renovations", email: "office@example.com", phone: "555-0199", address: "7 Industrial Way" },
        to: { name: "Taylor Brooks", address: "41 Birch Crescent" },
        date: today,
        currency: "CAD",
        tax: { bps: 500, label: "GST" },
        parts: [
          { kind: "text", id: "scope", text: "Remove the existing tub, vanity and floor. Supply and install a new tub, tile surround, vanity, toilet and floor. Plumbing and electrical to code, and all debris hauled away." },
          {
            kind: "lines",
            id: "work",
            title: "The work",
            items: [
              { id: "demo", text: "Demolition and disposal", qty: 1, unitCents: 140000 },
              { id: "plumbing", text: "Plumbing rough-in and fixtures", qty: 1, unitCents: 310000 },
              { id: "tile-ceramic", text: "Ceramic tile surround and floor", qty: 1, unitCents: 280000, kind: "choice", group: "Tile", on: true },
              { id: "tile-porcelain", text: "Large-format porcelain surround and floor", qty: 1, unitCents: 410000, kind: "choice", group: "Tile" },
              { id: "heated-floor", text: "Heated floor", qty: 1, unitCents: 120000, kind: "optional" },
              { id: "pot-lights", text: "Pot lights", qty: 2, unit: "lights", unitCents: 18000, kind: "optional", qtyRange: { min: 1, max: 6 } },
            ],
          },
          {
            kind: "choice",
            id: "start",
            ask: "Which start works for you?",
            options: [
              { id: "early", text: "The first week of next month" },
              { id: "later", text: "The third week of next month" },
            ],
          },
          { kind: "field", id: "access", ask: "How do we get in on work days?", type: "text", maxLength: 300 },
          { kind: "notice", id: "hidden", text: "This price covers what can be seen today. Rot, mould or wiring found behind the walls is extra, and no extra work starts until you have signed a change order for it." },
          { kind: "text", id: "terms", text: "A third is invoiced at the start, a third when the tile is in, and the rest on completion. Work is warrantied for two years." },
          { kind: "acknowledge", id: "ack-hidden", text: "I understand hidden damage is not included in this price." },
        ],
        signers: [{ id: "s1", name: "Taylor Brooks", email: "taylor@example.com" }],
      },
    },
    {
      slug: "consulting-retainer",
      title: "A consultant's monthly retainer",
      about: "A consultant offers a retainer. Shows hours the client sets inside a range, a choice of term, and a field for who approves the invoices.",
      doc: {
        yesdoc: 1,
        title: "Operations consulting retainer",
        from: { name: "Okoye Advisory", email: "ada@example.com" },
        to: { name: "Fernhill Dental Group" },
        date: today,
        currency: "USD",
        parts: [
          { kind: "text", id: "intro", text: "This sets up ongoing help with scheduling, billing and reporting across your three clinics. Choose the hours you want each month. You can change them later with a change order." },
          {
            kind: "lines",
            id: "retainer",
            title: "Each month",
            items: [
              { id: "hours", text: "Consulting", qty: 20, unit: "hours", unitCents: 18500, qtyRange: { min: 10, max: 60 } },
              { id: "report", text: "Monthly report with the numbers that changed", qty: 1, unitCents: 0 },
              { id: "onsite", text: "On-site day at a clinic", qty: 1, unit: "days", unitCents: 120000, kind: "optional", qtyRange: { min: 1, max: 4 } },
            ],
          },
          {
            kind: "choice",
            id: "term",
            ask: "How long should this run?",
            options: [
              { id: "three", text: "Three months, then we review" },
              { id: "six", text: "Six months" },
              { id: "open", text: "Month to month" },
            ],
            picked: "three",
          },
          { kind: "field", id: "start", ask: "What day should it start?", type: "date", min: today },
          { kind: "field", id: "approver", ask: "Who approves invoices on your side?", type: "text", maxLength: 120 },
          { kind: "text", id: "terms", text: "Invoiced at the start of each month for the hours chosen. Unused hours do not carry over. Either side can end this with 30 days' notice." },
          { kind: "acknowledge", id: "ack-notice", text: "I understand either side can end this with 30 days' notice." },
        ],
        signers: [{ id: "s1", name: "Dr. Robin Fernhill", email: "robin@example.com" }],
      },
    },
    {
      slug: "catering-order",
      title: "A caterer's event order",
      about: "A caterer quotes an event by the head. Shows a per-guest quantity the customer sets, a menu choice with no price, and dietary notes as a field.",
      doc: {
        yesdoc: 1,
        title: "Catering for the Hartwell reunion",
        from: { name: "Saffron Table Catering", email: "orders@example.com", phone: "555-0117" },
        to: { name: "Jamie Hartwell" },
        date: today,
        currency: "USD",
        tax: { bps: 800, label: "Sales tax" },
        parts: [
          { kind: "text", id: "intro", text: "Here is the order for your reunion. Set the number of guests, choose the menu, and tell us about any allergies." },
          {
            kind: "lines",
            id: "order",
            items: [
              { id: "dinner", text: "Dinner, served family style", qty: 40, unit: "guests", unitCents: 4800, qtyRange: { min: 20, max: 120 } },
              { id: "staff", text: "Service staff for four hours", qty: 2, unit: "staff", unitCents: 22000 },
              { id: "dessert", text: "Dessert table", qty: 1, unitCents: 38000, kind: "optional", on: true },
              { id: "bar", text: "Bar service, you supply the drinks", qty: 1, unitCents: 45000, kind: "optional" },
            ],
          },
          {
            kind: "choice",
            id: "menu",
            ask: "Which menu?",
            options: [
              { id: "harvest", text: "Harvest: roast chicken, squash, greens" },
              { id: "coast", text: "Coast: cedar salmon, potatoes, slaw" },
              { id: "garden", text: "Garden: all vegetarian" },
            ],
          },
          { kind: "field", id: "event-date", ask: "What is the date of the event?", type: "date", min: today },
          { kind: "field", id: "diet", ask: "Any allergies or diets we should plan for?", type: "text", required: false, maxLength: 500 },
          { kind: "notice", id: "count", text: "The guest count can be changed up to seven days before the event. After that the count you signed for is billed." },
          { kind: "acknowledge", id: "ack-count", text: "I understand the guest count is final seven days before the event." },
        ],
        signers: [{ id: "s1", name: "Jamie Hartwell", email: "jamie@example.com" }],
      },
    },
    {
      slug: "realtor-listing",
      title: "A realtor's listing proposal",
      about: "A realtor proposes how to market a house. Shows a package choice, an optional extra with a quantity, fields the seller fills in, and an acknowledgement.",
      doc: sampleDoc(today),
    },
  ];
}
