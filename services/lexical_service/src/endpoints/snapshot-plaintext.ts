import { OpenAPIRoute } from 'chanfana';
import type { Context } from 'hono';
import type { SerializedEditorState } from 'lexical';
import { z } from 'zod';
import { toPlaintext } from '../lib/convsersions';

// Unlike GET /plaintext/:docId this reads the caller's exact captured
// revision. A second sync-service read could pick up a different revision.
export class SnapshotPlaintextEndpoint extends OpenAPIRoute {
  schema = {
    request: {
      body: {
        content: {
          'application/json': {
            schema: z.object({
              root: z
                .object({
                  type: z.literal('root'),
                  children: z.array(z.unknown()),
                })
                .passthrough(),
            }),
          },
        },
      },
    },
    responses: {
      200: {
        description: 'Visible editor text',
        content: {
          'application/json': {
            schema: z.object({ text: z.string() }),
          },
        },
      },
    },
  };
  async handle(c: Context) {
    const { body } = await this.getValidatedData<typeof this.schema>();
    try {
      return c.json({ text: toPlaintext(body as SerializedEditorState) });
    } catch {
      return c.json({ error: 'Invalid editor state' }, 422);
    }
  }
}
