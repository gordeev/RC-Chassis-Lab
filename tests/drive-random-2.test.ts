import { describe } from 'vitest';
import { EVERY } from './helpers/drive';
import { randomSuite } from './helpers/driveRandom';

// (in two files, so that they run side by side)
describe('test drive: a minute of careless driving, the other half', () => randomSuite(EVERY.filter((_, i) => i % 2 === 1)));
