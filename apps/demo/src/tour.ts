// The front page's working agreement. It is the same card Claude and ChatGPT
// draw (agreement-view.ts), run in a frame on the front page with a sample
// booking, so the site shows the product as it is today and changes with it.
//
// The front page plays the chat: it hands the card the agreement, and answers
// the card's tool calls here. Every answer is worked out by the same code as a
// real agreement (previewDoc, freezeDoc, the schedule). Nothing is stored, no
// code is emailed and nothing is sealed: signing here is for show.

import { deflateRawSync, inflateRawSync } from "node:zlib";

import { addSignaturePage, checkMark, consent, drawVersion, freezeDoc, obligations, nextSays, previewDoc, PickError, sha256, type Answers, type Doc, type Mark } from "@yesdoc/core";

import { agreementView, type AgreementView } from "./agreement-view.ts";
import { examples } from "./examples.ts";

/** The code the card shows, since nothing is emailed here. */
export const TOUR_CODE = "246810";

type Result = { content: { type: "text"; text: string }[]; structuredContent?: Record<string, unknown>; isError?: true; _meta?: Record<string, unknown> };

const said = (text: string, data?: Record<string, unknown>, error?: true): Result => ({
  content: [{ type: "text", text }],
  ...(data ? { structuredContent: data } : {}),
  ...(error ? { isError: true as const } : {}),
});

/** Notes as the reader's own assistant leaves them: on what only it knows about its person. */
const NOTES: AgreementView["notes"] = {
  at: {
    second: [{ flag: "info", note: "You have 160 guests coming, and their own FAQ suggests a second photographer above 150." }],
    cancel: [{ flag: "attention", note: "The Old Mill hasn't confirmed your date yet, and inside 90 days this deposit is kept even if they cancel on you." }],
  },
};

/** The parts left out on the front page, so the sample fits on one screen beside the headline. */
const LEFT_OUT = new Set(["intro", "h-day", "venue", "guests", "h-terms", "payments", "terms", "album-cover"]);
const ITEMS_LEFT_OUT = new Set(["extra-hours", "album"]);

function bookingOf(today: string): Doc {
  const found = examples(today).find((one) => one.slug === "photography-booking");
  if (!found) throw new Error("The photography booking example is missing.");
  const full = found.doc as Doc;
  const parts = (full.parts as any[])
    .filter((part) => !LEFT_OUT.has(part.id))
    .map((part) =>
      part.kind === "lines"
        ? { ...part, title: undefined, items: part.items.filter((item: any) => !ITEMS_LEFT_OUT.has(item.id)).map(({ features: _features, ...item }: any) => item) }
        : part,
    );
  return { ...full, id: "tour-photography-booking", parts } as Doc;
}

/** The viewer has nothing to type: the sample comes answered, and signing fills itself in. */
function startAnswers(today: string): Answers {
  const day = new Date(`${today}T12:00:00Z`);
  day.setUTCDate(day.getUTCDate() + 240);
  return { group: { Coverage: "pkg-full" }, field: { "wedding-date": day.toISOString().slice(0, 10) } } as Answers;
}

const SIGNER = "Alex Kim";

/** "Alex Kim" in a script hand, as pen strokes in the pad's 1000 x 300 box (traced from the site's signature face). */
const ALEX_KIM: number[][][] = [[[161,211],[164,212],[167,213],[170,213],[173,213],[176,214],[179,214],[182,214],[185,214],[188,214],[191,214],[194,214],[197,214],[200,213],[203,213],[206,212],[209,211],[212,210],[215,210],[218,208],[221,207],[223,206],[225,205],[227,204],[229,203],[231,202],[233,201],[236,200],[238,198],[241,196],[243,195],[246,193],[249,190],[252,188],[253,186],[255,185],[256,183],[259,181],[260,179],[261,177],[263,176],[266,175],[269,173],[270,170],[272,167],[274,165],[275,163],[278,160],[279,158],[281,156],[283,153],[285,152],[287,149],[288,147],[291,144],[293,141],[295,139],[297,136],[299,133],[301,130],[303,127],[305,124],[308,121],[310,118],[311,116],[313,114],[314,112],[316,110],[317,108],[319,106],[320,104],[321,102],[323,101],[324,98],[326,97],[327,94],[329,93],[331,90],[332,88],[335,85],[337,83],[338,81],[340,80],[342,77],[345,74],[347,73],[350,71],[353,70],[355,68],[358,68],[361,69],[362,72],[362,75],[361,78],[361,81],[360,84],[359,87],[358,89],[357,91],[356,93],[355,95],[354,97],[354,100],[353,102],[352,104],[351,107],[350,109],[348,112],[347,114],[346,117],[345,120],[344,123],[342,126],[341,129],[339,132],[338,135],[337,138],[335,141],[334,144],[333,147],[331,150],[330,153],[328,156],[327,159],[325,162],[324,165],[323,168],[323,171],[321,173],[319,175],[317,177],[316,179],[315,182],[314,184],[313,186],[312,188],[311,191],[309,193],[308,195],[307,198],[305,201],[303,204],[301,207],[300,209],[298,211],[297,213],[295,214],[292,216],[289,215],[286,214],[285,212],[284,209],[282,207],[281,205],[280,203],[279,201],[278,199],[277,197],[275,195],[274,193],[273,191],[271,189],[269,186],[268,184],[265,181],[263,178]],[[204,156],[205,159],[206,161],[207,163],[209,164],[212,165],[215,167],[218,168],[221,169],[224,169],[226,170],[228,171],[231,171],[234,172],[237,172],[240,172],[243,173],[246,173],[249,174],[252,174],[254,173],[253,170],[252,168],[249,165],[247,164],[245,162],[242,161],[240,159],[237,158],[235,156],[232,155],[229,154],[226,153],[223,153],[220,152],[217,151],[214,151],[211,151],[208,152],[205,153],[205,155]],[[255,174],[258,175],[260,176]],[[269,175],[272,175],[275,175],[278,175],[281,175],[284,175],[287,175],[290,176],[293,176],[296,176],[299,176],[302,176],[305,176],[308,175],[311,175],[314,175],[315,176]],[[323,173],[326,174],[329,174],[332,174],[335,174],[338,174],[341,174],[344,174],[347,174],[350,174],[353,173],[356,173],[359,173],[362,172],[365,172],[368,172],[371,172],[372,174],[370,173]],[[363,203],[364,200],[364,197],[365,195],[365,192],[366,190],[368,187],[369,184],[371,181],[373,178],[374,175],[376,174],[377,171],[378,169],[379,167],[380,165],[382,163],[383,161],[385,159],[386,156],[388,154],[390,151],[392,148],[395,145],[397,142],[399,140],[401,137],[403,135],[404,133],[406,131],[408,129],[409,127],[411,126],[412,124],[414,122],[417,119],[420,116],[423,113],[426,110],[428,109],[429,107],[431,106],[433,105],[434,103],[436,102],[438,101],[440,100],[442,98],[444,97],[447,97],[450,97],[452,98],[452,101],[451,104],[450,107],[448,110],[446,112],[445,115],[443,116],[442,119],[440,120],[439,122],[436,125],[434,128],[432,129],[431,131],[429,132],[428,134],[426,135],[425,137],[423,138],[422,140],[419,143],[416,146],[414,148],[412,149],[409,152],[407,154],[405,155],[404,157],[402,158],[401,160],[399,161],[397,162],[396,164],[393,165],[392,167],[390,168],[388,170],[386,171],[384,173],[382,174],[379,176],[377,176]],[[363,207],[364,210],[365,212],[367,213],[370,214],[373,213],[376,213],[378,212],[381,211],[384,209],[387,207],[390,205],[393,203],[395,201],[398,200],[400,198],[402,197],[404,196],[405,194],[407,193],[410,192],[412,191],[414,192],[414,195],[414,198],[417,198],[420,198],[421,196],[423,195],[425,194],[427,192],[430,191],[431,189],[433,188],[435,186],[437,185],[439,183],[440,181],[442,179],[443,177],[444,174],[445,171],[443,169],[440,169],[437,169],[435,171],[433,172],[430,174],[428,175],[427,177],[425,178],[424,180],[422,181],[420,184],[418,187],[416,189],[415,191]],[[412,209],[412,206],[412,203],[413,200],[413,199]],[[413,210],[414,212],[417,213],[420,213],[423,213],[426,212],[429,212],[432,211],[435,210],[438,208],[441,207],[443,205],[446,204],[448,202],[450,201],[452,199],[455,198],[456,196],[458,195],[460,194],[462,193],[463,191],[465,190],[467,188],[469,187],[471,185],[473,183],[476,182],[478,182]],[[455,211],[458,209],[461,206],[464,204],[465,202],[467,201],[469,199],[472,198],[475,198],[476,196],[477,193],[478,190],[479,187],[479,184],[479,181],[479,178],[480,176],[481,174]],[[527,184],[524,185],[523,187],[520,189],[518,190],[516,192],[514,193],[512,195],[509,197],[507,199],[504,201],[501,203],[498,205],[496,206],[493,208],[491,209],[489,210],[487,211],[484,212],[481,213],[479,212],[477,210],[476,208],[476,205],[476,202],[476,199]],[[511,171],[509,172],[506,173],[504,174],[502,176],[500,177],[497,179],[494,181],[491,183],[488,185],[485,187],[482,188],[480,188]],[[554,220],[556,218],[558,216],[560,213],[563,211],[566,210],[568,209],[571,206],[574,203],[576,201],[577,199],[579,198],[580,196],[582,194],[583,192],[585,190],[587,188],[589,185],[591,182],[593,179],[596,176],[598,173],[600,170],[602,167],[604,165],[605,162],[607,160],[608,158],[610,156],[611,153],[613,151],[614,149],[615,147],[617,145],[618,142],[620,140],[621,138],[622,136],[623,134],[624,132],[626,130],[627,128],[628,125],[630,122],[631,119],[633,116],[634,113],[635,111],[636,109],[637,107],[638,104],[639,101],[640,98],[641,95],[642,92],[642,89],[642,86],[642,83],[641,80],[640,78],[639,75],[638,73],[636,72],[634,70],[632,68],[629,68],[626,67],[623,66],[620,66],[617,65],[614,65],[611,65],[608,65],[605,65],[602,65],[599,65],[596,65],[593,66],[590,66],[587,66],[584,67],[581,67],[578,67],[575,68],[572,68],[569,69],[566,69],[563,70],[560,71],[557,72],[554,74],[551,75],[549,77],[547,78],[546,80],[544,82],[544,85],[543,88],[545,91],[546,93],[548,94],[550,96],[553,97],[556,98],[559,99],[562,99],[564,100],[567,101],[570,101],[573,102],[576,102],[579,103],[582,103],[585,104],[588,104],[591,104],[594,105],[597,105],[600,107],[602,108],[605,109],[608,111],[609,113],[610,115],[611,116]],[[687,206],[684,208],[682,210],[680,211],[678,212],[676,213],[673,213],[670,214],[667,215],[664,216],[661,216],[658,216],[655,216],[652,215],[650,214],[649,212],[648,209],[647,206],[647,203],[647,200],[647,197],[648,194],[648,191],[649,188],[649,185],[650,182],[651,179],[652,176],[653,173],[654,170],[654,167],[655,164],[656,161],[657,158],[658,155],[659,153],[660,151],[660,148],[661,146],[662,144],[663,142],[663,139],[664,137],[665,135],[666,132],[666,129],[667,126],[664,126],[661,127],[659,129],[656,130],[654,132],[651,134],[648,135],[645,136],[642,137],[639,136],[639,133],[639,130],[641,127],[642,125],[644,123],[645,121],[647,120],[648,118],[651,116],[652,114],[655,112],[657,111],[660,109],[663,108],[666,108],[669,108],[670,110],[670,113],[671,115],[674,115],[677,114],[680,111],[682,110],[685,107],[687,105],[689,104],[690,102],[692,101],[694,99],[696,98],[697,96],[700,94],[703,91],[705,89],[707,88],[709,86],[711,85],[712,83],[714,82],[717,79],[720,77],[722,75],[724,74],[727,72],[728,70],[730,69],[732,68],[734,66],[737,64],[740,62],[742,61],[743,59],[746,58],[749,56],[752,55],[755,53],[758,52],[761,50],[764,49]],[[668,124],[669,121],[670,118],[670,116]],[[716,176],[714,179],[712,182],[710,183],[709,185],[708,187],[706,189],[705,191],[703,194],[701,197],[699,200],[698,203],[698,206],[697,209],[697,212],[700,212],[703,212],[706,211],[709,210],[711,208],[713,207],[715,205],[717,204],[719,203],[721,201],[724,200],[725,198],[728,197],[730,195],[732,194],[734,192],[736,191],[738,190],[740,189],[742,188],[744,189],[746,187],[747,185],[749,183],[751,180],[751,178]],[[731,211],[733,209],[734,207],[736,206],[738,203],[738,200],[740,198],[741,195],[742,193],[742,190],[740,191]],[[738,205],[741,205],[744,204],[745,202],[748,201],[749,199],[752,197],[754,196],[756,194],[758,192],[760,191],[763,189],[765,187],[767,185],[769,184],[771,182],[773,181],[776,180],[778,180]],[[762,209],[765,208],[765,205],[766,202],[768,199],[770,196],[772,194],[774,192],[775,190],[777,188],[778,186],[779,183],[780,181],[782,179],[782,178]],[[811,181],[809,183],[808,185],[806,186],[805,188],[802,189],[799,189],[796,190],[793,192],[790,194],[788,195],[785,197],[783,199],[781,200],[779,202],[777,203],[775,204],[773,206],[770,207],[767,208],[766,208]],[[845,181],[842,183],[840,184],[838,186],[836,188],[833,190],[830,192],[827,195],[824,197],[821,199],[819,201],[816,203],[813,205],[811,206],[809,208],[806,209],[804,210],[802,211],[800,212],[797,213],[794,213],[793,210],[794,207],[795,204],[796,202],[797,200],[799,198],[800,196],[801,194],[802,191],[802,190]]];

function signatureStrokes(): number[][][] {
  return ALEX_KIM;
}

const clean = (value: unknown): Answers => (value && typeof value === "object" && !Array.isArray(value) ? (value as Answers) : {});

/** The signed sample, packed into its PDF's address: nothing is kept, so the address carries it. */
type Signed = { answers: Answers; name: string; mark: Mark; on: string };

/** At most this many points of the drawn mark travel in the address. */
const MOST_POINTS = 400;

function thin(mark: Mark): Mark {
  const points = mark.reduce((sum, stroke) => sum + stroke.length, 0);
  const every = Math.max(1, Math.ceil(points / MOST_POINTS));
  return mark.map((stroke) => stroke.filter((_, i) => i % every === 0 || i === stroke.length - 1)).slice(0, 60);
}

function pdfUrlOf(signed: Signed): string {
  return `/tour/pdf?d=${deflateRawSync(Buffer.from(JSON.stringify(signed))).toString("base64url")}`;
}

function viewOf(doc: Doc, answers: Answers, o: { signedOn?: string; today: string; first?: true; signed?: Signed }): AgreementView {
  const { ack: _ack, ...given } = answers;
  const shown = previewDoc(doc, o.signedOn ? answers : given, 1);
  const ticks = shown.todo.filter((p) => p.at.startsWith("ack."));
  let closed: string | undefined;
  if (o.signedOn) {
    const total = shown.shown.totalCents ?? 0;
    const due = obligations(doc, shown.answers, { totalCents: total, signedOn: o.signedOn, today: o.today, paidCents: 0 });
    closed = `This agreement is signed.${due.next ? ` Next: ${nextSays(due.next, doc.currency)}` : ""} Both of you keep a sealed copy, and this link keeps track of what is due.`;
  }
  return agreementView({
    doc,
    shown: shown.shown,
    answers: shown.answers,
    todo: o.signedOn ? [] : shown.todo.filter((p) => !p.at.startsWith("ack.")),
    toTick: o.signedOn ? 0 : ticks.length,
    problems: o.signedOn ? [] : shown.problems,
    notes: NOTES,
    link: "/guides/photography-booking",
    signUrl: "/guides/photography-booking",
    ...(o.signedOn ? { closed } : { sign: { rev: 1 } }),
    ...(o.first ? { demoFill: true as const } : {}),
    ...(o.signed ? { signedBy: { name: o.signed.name, on: o.signed.on, mark: o.signed.mark }, pdfUrl: pdfUrlOf(o.signed) } : {}),
  });
}

/** The agreement as the card first draws it. */
export function tourStart(today: string): Result {
  return { ...said("The booking from Half Light Photo, with your assistant's notes.", { ok: true, view: viewOf(bookingOf(today), startAnswers(today), { today, first: true }) }), _meta: { "yesdoc/pass": "tour" } };
}

/** One of the card's tool calls, answered as the real connector would, with nothing kept. */
export function tourCall(name: unknown, args: Record<string, unknown>, today: string): Result {
  const doc = bookingOf(today);
  switch (name) {
    case "try_answers":
      return said("Nothing is kept.", { ok: true, view: viewOf(doc, clean(args.answers), { today }) });
    case "card_start_signing": {
      try {
        const { frozen } = freezeDoc(doc, clean(args.answers), 1);
        return said("The version to sign is ready in the card.", { ok: true, signing: { n: 1, consent: consent(frozen), signers: frozen.signers.map((one) => ({ id: one.id, name: one.name })), fill: { name: SIGNER, strokes: signatureStrokes() } } });
      } catch (problem) {
        if (problem instanceof PickError) return said(problem.message, undefined, true);
        throw problem;
      }
    }
    case "card_send_code":
      return said("A code went to a•••@example.com.", { ok: true, challenge: "tour", sentTo: "a•••@example.com", demoCode: TOUR_CODE });
    case "card_sign": {
      if (String(args.code ?? "").replace(/\s/g, "") !== TOUR_CODE) return said(`That code is not right. Here it is always ${TOUR_CODE}.`, { code: "code_wrong" }, true);
      const answers = clean(args.answers);
      let mark: Mark;
      try {
        mark = thin(checkMark(args.mark));
      } catch {
        return said("Draw your signature in the box.", undefined, true);
      }
      const name = String(args.name ?? "").trim().slice(0, 200) || SIGNER;
      const signed: Signed = { answers, name, mark, on: today };
      return said("Signed. Thank you.", { ok: true, signed: true, say: "Signed. On a real agreement both of you now get a sealed copy.", view: viewOf(doc, answers, { signedOn: today, today, signed }) });
    }
    default:
      return said("This sample answers only what the card asks.", undefined, true);
  }
}

/** The sample's signed PDF, drawn by the same code as a real one, from what its address carries. Not sealed. */
export async function tourPdf(packed: string, today: string): Promise<Uint8Array | undefined> {
  let signed: Signed;
  try {
    const raw = JSON.parse(inflateRawSync(Buffer.from(packed, "base64url"), { maxOutputLength: 64 * 1024 }).toString("utf8"));
    signed = { answers: clean(raw.answers), name: String(raw.name ?? SIGNER).slice(0, 200), mark: checkMark(raw.mark), on: /^\d{4}-\d{2}-\d{2}$/.test(String(raw.on)) ? String(raw.on) : today };
  } catch {
    return undefined;
  }
  const doc = bookingOf(today);
  let made: ReturnType<typeof freezeDoc>;
  try {
    made = freezeDoc(doc, signed.answers, 1);
  } catch {
    return undefined;
  }
  const shown = await drawVersion(made.frozen, made.fingerprint);
  const pages = await addSignaturePage(shown, {
    title: made.frozen.title,
    n: 1,
    versionFingerprint: made.fingerprint,
    shownPdfSha256: sha256(shown),
    // Saved without object streams, so each page is a plain "/Type /Page" object.
    shownPages: (Buffer.from(shown).toString("latin1").match(/\/Type\s*\/Page(?![s\w])/g) ?? []).length,
    signatures: [{ signerName: made.frozen.signers[0]?.name ?? signed.name, typedName: signed.name, proof: "A sample on the YesDoc front page. No code was sent.", signedAt: `${signed.on}T12:00:00Z`, mark: signed.mark }],
    consent: consent(made.frozen),
    logHead: "sample",
    logLength: 0,
    sealedBy: undefined,
    demo: true,
  });
  return pages.save({ useObjectStreams: false });
}
