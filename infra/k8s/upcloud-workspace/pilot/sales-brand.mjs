// Run on stdin in the sales pod, before opening Sales setup for the first time.
import { readFileSync } from 'node:fs';
import pg from 'pg';
import { soleTeam } from './access.ts';
import { transaction } from './database.ts';
import { readLogo, readSettings, saveLogo, saveSettings } from './settings-store.ts';

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
try {
  const team = await soleTeam(pool);
  const logo = readFileSync(0).toString('base64');
  await transaction(pool, async (db) => {
    const { revision, settings } = await readSettings(db, team);
    if (revision !== 0 || (await readLogo(db, team))) {
      throw new Error('Already configured. Use Sales setup instead.');
    }
    await saveSettings(db, team, 'operator', {
      baseRevision: revision,
      settings: {
        ...settings,
        company: { ...settings.company, color: '#6e00fd' },
      },
    });
    await saveLogo(db, team, 'operator', logo);
  });
} finally {
  await pool.end();
}
