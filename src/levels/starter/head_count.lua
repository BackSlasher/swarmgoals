-- Head count
-- Out of the van's trick, plan()[x - 2], assumed the pad started at x = 3
-- with no gaps. Tonight the drones sit wherever the quay is dry.
--
-- plan()[k] is the k-th star from the left.
-- neighbors() lists every drone your radio can hear. Each entry n has
-- n.id, n.dx and n.dy: where that drone is, relative to you.
-- n.dx < 0 means it is somewhere to your left.

-- Up here runs once, on the pad, before anyone moves.
local rank = 1 -- my place in line, counted from the left
for _, n in ipairs(neighbors()) do
  -- TODO: every drone to my left pushes me one place further down the line
end
local me <const> = plan()[rank]

function step()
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
