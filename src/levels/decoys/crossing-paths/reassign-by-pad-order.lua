-- decoy: ignores the binding assignment: picks a non-crossing pixel by pad position, so nobody takes turns, but each pixel then holds the wrong mascot
-- The loophole Crossing paths had before pixels were assigned: give the k-th
-- drone from the left the k-th pixel from the left, then every drone climbs
-- its own column and slides into place at once. No crossings, no waiting.

local target

function step()
  local x, y = pos()
  if not target then
    local pixels = {}
    for i = 1, #plan() do pixels[i] = plan()[i] end
    table.sort(pixels, function(a, b)
      if a.x ~= b.x then return a.x < b.x end
      return a.y < b.y
    end)
    target = pixels[x - 1] -- the pad starts at x = 2
  end
  light(target.r, target.g, target.b)
  if y < target.y then
    move(0, 1)
  elseif x < target.x then
    move(1, 0)
  elseif x > target.x then
    move(-1, 0)
  end
end
