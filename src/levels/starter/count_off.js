// Count off
// This is Head count's code. With radios that reach two cells, nobody can
// see more than two drones on their left. Run it and look at the ranks.
//
// broadcast(key, value) is heard by your neighbours on the next tick:
// they find it in n.data[key]. Say it again every tick you want it heard.
// The plan has plan().length pixels, so you know how many drones there are.
//
// The plan: count off along the line, wait until everyone knows their
// number, then all leave together.

let t = 0; // the tick number, the same on every drone: you'll need it so everyone leaves together
let rank = null; // my place in line, counting from 0 (null: not known yet)

function step() {
  t += 1;
  const { x, y } = pos();
  if (rank === null) {
    rank = 0;
    for (const n of neighbors()) {
      if (n.dx < 0) rank += 1;
    }
  }
  // TODO: pass the count along the line, e.g. broadcast("n", rank)
  const me = plan()[rank];
  light(me.r, me.g, me.b);
  // slide along the pad row first, then fly forward: sliding together keeps
  // the line in order, and then every drone has its own column
  if (x < me.x) {
    move(1, 0);
  } else if (x > me.x) {
    move(-1, 0);
  } else if (y < me.y) {
    move(0, 1);
  }
}
