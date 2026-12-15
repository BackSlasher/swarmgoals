-- Count off: reference solution.
-- The drone with nobody on its left is number one. Everyone else waits until
-- the nearest drone on its left has a number, and takes one more. Pad gaps
-- are at most one cell, so that drone is always within radio range 2.
-- Drone k learns its number on tick k, so by tick #plan() everyone knows,
-- and everyone leaves together: slide along the pad row, then fly forward.
-- Leaving together is what keeps the slide safe.

t = 0

function step()
  t = t + 1
  if not n then
    local left -- the nearest drone on my left
    for _, o in ipairs(neighbors()) do
      if o.dx < 0 and (not left or o.dx > left.dx) then left = o end
    end
    if not left then
      n = 1
    elseif left.data.n then
      n = left.data.n + 1
    end
  end
  broadcast("n", n)
  if t <= #plan() then return end -- let the count reach the far end

  local me = plan()[n]
  local x, y = pos()
  light(me.r, me.g, me.b)
  if x < me.x then
    move(1, 0)
  elseif x > me.x then
    move(-1, 0)
  elseif y < me.y then
    move(0, 1)
  end
end
