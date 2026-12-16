// Wake-up call
// plan().frames[k] lists the slots of frame k (frames count from 0), one per
// pad column, left to right: {x, y, r, g, b}. Your pad column is your column
// in every frame, so you only fly forward and back.
//
// Not every drone boots on tick 1. Until it boots, a drone sits dark on the
// pad and runs no code: neighbors() lists it, but its data is empty. Your own
// tick count starts when you boot, so it won't match anyone else's.
//
// The plan: move on to the next frame only once the whole swarm has held this
// one for plan().hold ticks. Nobody can see the whole swarm, so each drone
// works it out from what its neighbours say, and says how it is doing itself.

const frames = plan().frames;

let frame = 0; // the frame being shown, counting from 0

function mySlot(x) {
  for (const s of frames[frame]) {
    if (s.x === x) return s;
  }
}

function step() {
  const { x, y } = pos();
  const s = mySlot(x);
  const placed = y === s.y;
  // TODO: listen to your neighbours, and tell them how you are doing (broadcast)
  if (placed) {
    light(s.r, s.g, s.b);
    // TODO: once the whole swarm has held this frame, move on: frame += 1
    // (but not past the last frame, frames.length - 1)
  } else {
    light(0, 0, 0);
    if (y < s.y) {
      move(0, 1);
    } else {
      move(0, -1);
    }
  }
}
