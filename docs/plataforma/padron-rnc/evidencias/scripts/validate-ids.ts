import { readFileSync } from 'node:fs';
import { isValidDominicanTaxId } from '../../../../../apps/backend/api/src/app/markets/do/identity';

const ids = readFileSync(process.argv[2], 'utf8').split('\n').filter(Boolean);
let fail9 = 0;
let fail11 = 0;
let otherLength = 0;
const failing: string[] = [];
for (const id of ids) {
  if (id.length !== 9 && id.length !== 11) {
    otherLength += 1;
    continue;
  }
  if (!isValidDominicanTaxId(id)) {
    if (id.length === 9) fail9 += 1;
    else fail11 += 1;
    failing.push(id);
  }
}
console.log(JSON.stringify({ total: ids.length, fail9, fail11, otherLength, failing }));
