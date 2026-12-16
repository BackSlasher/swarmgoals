// Unbounded allocation in step(): the per-drone memory cap must stop it
// cleanly (the drone dies, the rest of the simulation keeps running).

const hoard = [];

let block = "x";
for (let k = 0; k < 10; k++) block += block; // 1024 characters

function step() {
  let i = 0;
  while (true) {
    i += 1;
    hoard.push(block + i);
  }
}
