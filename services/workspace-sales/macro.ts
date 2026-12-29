// Calls to Macro's own services on behalf of a teammate. They run with that
// person's rights: the storage service checks its own access rules.
import { z } from 'zod';
import { type Pipeline, pipelineSchema } from './shared/api.ts';

export type FieldValue = { field: string; value: string };

/** `code` is safe to store and log; it never holds a response. */
export class MacroError extends Error {
  readonly code: string;

  constructor(code: string) {
    super(code);
    this.code = code;
  }
}

export type MacroClient = ReturnType<typeof createMacroClient>;

const entrySchema = z.object({
  entryId: z.uuid(),
  fields: z.record(z.string(), z.object({ value: z.unknown() })),
});
export type DealEntry = z.infer<typeof entrySchema>;

const timeoutMs = 10_000;

export function createMacroClient(settings: {
  storageUrl: string;
  /** Null where the installation has no mail service. */
  emailUrl: string | null;
  internalKey: string;
  fetch?: typeof fetch;
}) {
  const send = settings.fetch ?? fetch;

  async function call<T>(
    url: string,
    method: string,
    headers: Record<string, string>,
    body: unknown,
    schema: z.ZodType<T>
  ): Promise<T> {
    let response: Response;
    try {
      response = await send(url, {
        method,
        headers: { ...headers, 'content-type': 'application/json' },
        body: body === undefined ? null : JSON.stringify(body),
        redirect: 'error',
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch {
      throw new MacroError('unreachable');
    }
    if (!response.ok) {
      await response.body?.cancel();
      throw new MacroError(`http_${response.status}`);
    }
    const parsed = schema.safeParse(await response.json().catch(() => null));
    if (!parsed.success) throw new MacroError('unexpected_answer');
    return parsed.data;
  }

  const as = (userId: string) => ({
    'x-internal-auth-key': settings.internalKey,
    'x-internal-macro-user-id': userId,
  });
  const storage = <T>(
    userId: string,
    method: string,
    path: string,
    body: unknown,
    schema: z.ZodType<T>
  ) => call(settings.storageUrl + path, method, as(userId), body, schema);

  return {
    canSendMail: settings.emailUrl !== null,

    /** The pipelines the person can see, with their fields by name. */
    listPipelines: (userId: string): Promise<Pipeline[]> =>
      storage(
        userId,
        'GET',
        '/crm/pipelines/details',
        undefined,
        z.array(pipelineSchema)
      ),

    /** The company's entries in one pipeline the person can see. */
    async companyDeals(
      userId: string,
      pipelineId: string,
      companyId: string
    ): Promise<DealEntry[]> {
      const groups = await storage(
        userId,
        'POST',
        '/crm/pipelines/record-entries',
        { recordIds: [companyId] },
        z.array(
          z.object({
            pipeline: z.object({ id: z.uuid() }),
            entries: z.array(entrySchema),
          })
        )
      );
      return groups
        .filter((group) => group.pipeline.id === pipelineId)
        .flatMap((group) => group.entries);
    },

    async addDeal(
      userId: string,
      pipelineId: string,
      companyId: string,
      set: FieldValue[]
    ): Promise<string> {
      const { added } = await storage(
        userId,
        'POST',
        `/crm/pipelines/${pipelineId}/entries`,
        { allowDuplicates: true, entries: [{ recordId: companyId, set }] },
        z.object({ added: z.array(entrySchema).min(1) })
      );
      const [entry] = added;
      if (!entry) throw new MacroError('unexpected_answer');
      return entry.entryId;
    },

    async updateDeal(
      userId: string,
      pipelineId: string,
      entryId: string,
      set: FieldValue[]
    ): Promise<void> {
      await storage(
        userId,
        'PATCH',
        `/crm/pipelines/${pipelineId}/entries`,
        { updates: [{ entryId, set }] },
        z.unknown()
      );
    },

    /** Adds a bot that may post in this channel only, and returns its token. */
    async createChannelBot(
      userId: string,
      channelId: string,
      name: string
    ): Promise<string> {
      const created = await storage(
        userId,
        'POST',
        `/channels/${channelId}/bots/scoped`,
        { name, handle: `sales-${crypto.randomUUID().slice(0, 8)}` },
        z.object({ bot_token: z.string().min(1) })
      );
      return created.bot_token;
    },

    async postMessage(
      channelId: string,
      botToken: string,
      content: string
    ): Promise<void> {
      await call(
        `${settings.storageUrl}/channels/${channelId}/webhook`,
        'POST',
        { 'x-macro-bot-token': botToken },
        { content },
        z.unknown()
      );
    },

    /** Sends from the person's own mailbox. */
    async sendMail(
      userId: string,
      mail: { to: string; name: string; subject: string; markdown: string }
    ): Promise<void> {
      if (settings.emailUrl === null) throw new MacroError('no_mail_service');
      await call(
        `${settings.emailUrl}/email/messages`,
        'POST',
        as(userId),
        {
          message: {
            subject: mail.subject,
            to: [{ email: mail.to, name: mail.name || null }],
            body_markdown: mail.markdown,
          },
        },
        z.unknown()
      );
    },
  };
}
