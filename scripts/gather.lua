-- Gather: scattered drones gather into one compact cluster without colliding.
-- Lua twin of the mock "gather" program (src/engine/mockprograms.ts).
--
-- Direction: every drone floods the smallest id it has heard of ("lead") and
-- its hop count to it. A drone whose upstream neighbour (hop - 1) is more than
-- one cell away moves towards it, so the swarm contracts along a tree instead
-- of splitting into local clumps. Next to its upstream neighbour, it moves
-- towards the mean position of all its neighbours, sometimes sliding sideways
-- when that way is blocked so the cluster packs.
--
-- Safety: two-phase cell reservation on alternating ticks.
--   odd tick  (propose): pick a free adjacent cell, broadcast("want", cell).
--                        Nobody moves on odd ticks.
--   even tick (commit):  move there unless a neighbour with a lower id wanted
--                        the same cell (its broadcast arrives now).

local MAX_HOPS = 64

t = 0          -- own tick counter (every drone starts on the same tick)
want = nil     -- {x=, y=} proposed this cycle
lead = 0
hop = 0

local function sign(v)
  if v > 0 then return 1 elseif v < 0 then return -1 else return 0 end
end

function init()
  lead = id()
  light(90, 90, 220)
end

function step()
  t = t + 1
  local x, y = pos()
  local me = id()
  local nb = neighbors()

  local function occupied(cx, cy)
    for _, o in ipairs(nb) do
      if x + o.dx == cx and y + o.dy == cy then return true end
    end
    return false
  end

  -- Leader election by min-id flooding.
  lead, hop = me, 0
  for _, o in ipairs(nb) do
    local ol, oh = o.data.lead, o.data.hop
    if ol ~= nil and oh ~= nil and oh + 1 <= MAX_HOPS then
      if ol < lead or (ol == lead and oh + 1 < hop) then
        lead, hop = ol, oh + 1
      end
    end
  end
  broadcast("lead", lead)
  broadcast("hop", hop)
  local k = math.min(hop, 8)
  light(240 - k * 25, 80 + k * 15, 60 + k * 20)

  if t % 2 == 1 then
    -- propose
    want = nil
    if #nb == 0 then
      status("alone")
      return
    end
    local up = nil
    for _, o in ipairs(nb) do  -- sorted by id, so this picks the lowest id
      if o.data.lead == lead and o.data.hop == hop - 1 then
        up = o
        break
      end
    end
    local sx, sy = 0, 0
    if up ~= nil and up.dist > 1 then
      sx, sy = up.dx, up.dy
    else
      for _, o in ipairs(nb) do
        sx = sx + o.dx
        sy = sy + o.dy
      end
    end
    local ax, ay = sign(sx), sign(sy)
    local options = {}
    if math.abs(sx) >= math.abs(sy) then
      if ax ~= 0 then options[#options + 1] = {ax, 0} end
      if ay ~= 0 then options[#options + 1] = {0, ay} end
    else
      if ay ~= 0 then options[#options + 1] = {0, ay} end
      if ax ~= 0 then options[#options + 1] = {ax, 0} end
    end
    -- Blocked? Sometimes slide sideways, but only towards a side where some
    -- neighbour is, so we never cross the map edge.
    local allBlocked = #options > 0
    for _, d in ipairs(options) do
      if not occupied(x + d[1], y + d[2]) then allBlocked = false end
    end
    if allBlocked and math.random() < 0.25 then
      local side = (math.random() < 0.5) and 1 or -1
      local sdx, sdy
      if options[1][1] ~= 0 then sdx, sdy = 0, side else sdx, sdy = side, 0 end
      for _, o in ipairs(nb) do
        if o.dx * sdx + o.dy * sdy > 0 then
          options[#options + 1] = {sdx, sdy}
          break
        end
      end
    end
    for _, d in ipairs(options) do
      if not occupied(x + d[1], y + d[2]) then
        want = {x = x + d[1], y = y + d[2]}
        broadcast("want", want)
        break
      end
    end
    status(want and "proposing" or "settled")
  else
    -- commit
    local w = want
    want = nil
    if w == nil then return end
    for _, o in ipairs(nb) do
      local ow = o.data.want
      if o.id < me and ow ~= nil and ow.x == w.x and ow.y == w.y then
        status("yielding")
        return
      end
    end
    if not occupied(w.x, w.y) then
      move(w.x - x, w.y - y)
      status("moving")
    end
  end
end
