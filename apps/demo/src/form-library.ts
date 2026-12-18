// One private catalogue per account. PDFs stay in the existing immutable blob
// store. A catalogue change must never rewrite a proposal or a sent agreement.
import { createHash, randomUUID } from "node:crypto";
import { LogConflict, nextLine, type Store, checkDoc, YesdocError, type Doc, type SigningService } from "@yesdoc/core";

export interface FormLibraryStore {
  read(owner: string): Promise<string | null>;
  replace(owner: string, previous: string | null, body: string): Promise<boolean>;
}

export function memoryFormLibrary(): FormLibraryStore {
  const libraries = new Map<string, string>();
  return {
    async read(owner) { return libraries.get(owner) ?? null; },
    async replace(owner, previous, body) {
      if ((libraries.get(owner) ?? null) !== previous) return false;
      libraries.set(owner, body);
      return true;
    },
  };
}

// Same account register pattern as bookkeeping. Only read the current head,
// even after many edits. Older releases ignore this private namespace.
export function accountFormLibrary(store: Store): FormLibraryStore {
  const register = (owner: string) => "host:forms:" + createHash("sha256").update(owner).digest("hex");
  return {
    async read(owner) {
      const head = await store.logHead(register(owner));
      return head ? head.data.body as string : null;
    },
    async replace(owner, previous, body) {
      const key = register(owner);
      const head = await store.logHead(key);
      if ((head?.data.body ?? null) !== previous) return false;
      const line = nextLine(key, head, { kind: "forms.saved", data: { body } });
      try {
        await store.appendEvent(key, line, line.prev);
        return true;
      } catch (error) {
        if (error instanceof LogConflict) return false;
        throw error;
      }
    },
  };
}

type Layout = {
  roles: Pick<Doc["signers"][number], "id" | "order">[];
  places: NonNullable<Doc["form"]>["places"];
};
type Template = { id: string; name: string; folder: string; pdf: string; pageCount: number; layout?: Layout };
type Args = Record<string, unknown>;

function invalid(message: string): never { throw new YesdocError("bad_template", message); }
function label(value: unknown, optional = false): string {
  if (typeof value !== "string" || /[\x00-\x1f\x7f]/.test(value)) invalid("Use a single line for the name or folder.");
  const text = value.normalize("NFC").trim().replace(/\s+/gu, " ");
  if ((!text && !optional) || text.length > 120) invalid("Give the form a short name. Names and folders can have up to 120 characters.");
  return text;
}
const key = (s: string) => s.normalize("NFKC").toLowerCase();

function find(all: Template[], name: unknown): Template {
  const wanted = key(label(name));
  const found = all.find(t => key(t.name) === wanted);
  if (!found) invalid("No saved form with that name. Use list_templates to check the names.");
  return found;
}

export function describeTemplate(t: Template) {
  return { name: t.name, folder: t.folder, pageCount: t.pageCount, roles: t.layout?.roles ?? [], fieldCount: t.layout?.places.length ?? 0 };
}

// Validate positions using the same rules as a real proposal. Only the layout
// survives. No document, client, prefilled answers or signature is accepted.
async function checkedLayout(service: SigningService, pdf: string, value: unknown): Promise<Layout> {
  const { roles, places } = (value ?? {}) as Args;
  if (!Array.isArray(roles) || !Array.isArray(places) || Object.keys(value as Args).some(k => !["roles", "places"].includes(k)))
    invalid("Supply layout.roles and layout.places only.");
  const signers = roles.map((role, i) => {
    if (!role || typeof role !== "object" || Object.keys(role).some(k => !["id", "order"].includes(k)))
      invalid("Use a generic role id and optional signing order only. Leave out names and contact information.");
    return { ...role, name: "Signer " + (i + 1), email: "role" + i + "@example.com" };
  });
  const doc = checkDoc({
    id: "template", yesdoc: 1, title: "Form", from: { name: "Sender" }, to: { name: "Recipient" },
    date: "2026-01-01", currency: "CAD", parts: [{ kind: "text", id: "review", text: "Review the form." }],
    signers, form: { pdf, places },
  });
  await service.checkForm(doc);
  return { roles, places };
}

export function templateLibrary(store: FormLibraryStore, service: SigningService) {
  const read = async (owner: string) => {
    const previous = await store.read(owner);
    return { previous, all: JSON.parse(previous ?? "[]") as Template[] };
  };
  // Never overwrite a simultaneous edit. Retry independent additions (e.g.
  // several attachments dropped in one chat) against the latest catalogue.
  async function write(owner: string, change: (all: Template[]) => Template) {
    for (let attempt = 0; attempt < 8; attempt++) {
      const { previous, all } = await read(owner);
      const item = change(all);
      const body = JSON.stringify(all);
      if (all.length > 100 || Buffer.byteLength(JSON.stringify({ body })) > 512 * 1024) invalid("The form library is full. Remove an unused template first.");
      if (await store.replace(owner, previous, body)) return describeTemplate(item);
    }
    invalid("The library is busy. Check list_templates and try again.");
  }

  return {
    async list(owner: string, args: Args) {
      const query = key(label(args.query ?? "", true));
      const folder = args.folder === undefined ? undefined : key(label(args.folder, true));
      const { all } = await read(owner);
      return all.filter(t => (folder === undefined || key(t.folder) === folder) && (key(t.name).includes(query) || key(t.folder).includes(query)))
        .sort((a, b) => a.name.localeCompare(b.name)).map(describeTemplate);
    },
    async open(owner: string, name: unknown) { return find((await read(owner)).all, name); },
    async save(owner: string, upload: { pdf: string; pages: unknown[] }, args: Args) {
      const name = label(args.name);
      const folder = label(args.folder ?? "", true);
      const layout = args.layout === undefined ? undefined : await checkedLayout(service, upload.pdf, args.layout);
      return write(owner, all => {
        if (all.some(t => key(t.name) === key(name))) invalid("That name is already in use. Open the existing template or choose a different name.");
        const item = { id: randomUUID(), name, folder, pdf: upload.pdf, pageCount: upload.pages.length, layout };
        all.push(item);
        return item;
      });
    },
    async edit(owner: string, args: Args, remove = false) {
      const original = find((await read(owner)).all, args.template);
      const name = args.name === undefined ? original.name : label(args.name);
      const folder = args.folder === undefined ? original.folder : label(args.folder, true);
      const layout = args.layout === undefined ? original.layout : args.layout === null ? undefined : await checkedLayout(service, original.pdf, args.layout);
      return write(owner, all => {
        const index = all.findIndex(t => t.id === original.id);
        if (JSON.stringify(all[index]) !== JSON.stringify(original)) invalid("That template changed. Open it again before editing.");
        if (remove) {
          all.splice(index, 1);
          return original;
        }
        if (all.some(t => t.id !== original.id && key(t.name) === key(name))) invalid("That name is already in use. Choose a different name.");
        return all[index] = { ...original, name, folder, layout };
      });
    },
  };
}
