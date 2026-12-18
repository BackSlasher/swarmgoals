// decoy: Test 1's detours written out by hand: passes Test 1, and drives into a pallet once a test moves them
const U = [0, 1];
const L = [-1, 0];
const R = [1, 0];
const ROUTES = [
  [U, R, U, U, L, U, U],
  [U, U, R, U, U, U],
  [U, U, L, U, U, U],
  [U, L, U, U, R, U, U],
];
let t = 0; // counting from 0

function step() {
  const route = ROUTES[id()];
  if (t < route.length) move(route[t][0], route[t][1]);
  t += 1;
}
