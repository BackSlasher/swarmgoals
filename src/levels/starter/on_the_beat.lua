-- On the beat
-- plan().frames[k] lists the slots of frame k, one per pad column, left to
-- right: {x=, y=, r=, g=, b=}. A slot with r = g = b = 0 is dark.
-- The pad order changes between tests: id() is not where you start.

frame = 1

local function mySlot(x)
  for _, s in ipairs(plan().frames[frame]) do
    if s.x == x then return s end
  end
end

function step()
  local x, y = pos()
  local s = mySlot(x)
  if y < s.y then
    move(0, 1)
  elseif y > s.y then
    move(0, -1)
  else
    light(s.r, s.g, s.b)
    -- TODO: when should this drone move on to the next frame?
  end
end
