/**
 * Adds the fictional names in scripts/fixtures/private-names.example.json to the leak
 * check of this process and its children. Test suites import this first, so they can
 * plant a "private" name without anyone's real one being in the repository.
 */
import { fileURLToPath } from 'node:url';

process.env.ORCHARD_EXTRA_PRIVATE_NAMES ??= fileURLToPath(new URL('../fixtures/private-names.example.json', import.meta.url));
