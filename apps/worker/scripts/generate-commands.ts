import { writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import '../src/actions';
import { buildDiscordCommands } from '../src/actions/discord-commands';

const manifestPath = fileURLToPath(new URL('../commands.json', import.meta.url).href);
await writeFile(manifestPath, `${JSON.stringify(buildDiscordCommands(), null, '\t')}\n`, 'utf8');
console.log(`wrote ${manifestPath}`);
