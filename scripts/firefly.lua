-- Firefly sync: random blinking converges to synchronised blinking.
-- Lua twin of the mock "firefly" program (src/engine/mockprograms.ts).
--
-- A phase counter wraps every PERIOD ticks and the drone flashes when it wraps.
-- Seeing a neighbour's flash (sent last tick, so that neighbour's phase is now
-- 1) makes a drone that is at most half a period behind jump to that phase.
-- Drones that are ahead do nothing and get caught up with.

PERIOD = 24
phase = 0
lit = 0

local function show()
  if lit > 0 then
    light(255, 220, 60)
    status("flash")
  else
    light(20, 20, 50)
    status("dark")
  end
end

function init()
  phase = math.random(0, PERIOD - 1)
  show()
end

function step()
  local saw = false
  for _, o in ipairs(neighbors()) do
    if o.data.flash == true then saw = true break end
  end

  local p = phase + 1
  if saw then
    local f = (1 - p) % PERIOD       -- how far behind a drone that flashed last tick we are
    if f > 0 and f <= PERIOD / 2 then p = p + f end
  end

  lit = math.max(0, lit - 1)
  if p >= PERIOD then
    p = p - PERIOD
    lit = 2
    broadcast("flash", true)
  end
  phase = p
  show()
end
