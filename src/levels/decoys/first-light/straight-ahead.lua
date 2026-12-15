-- decoy: ignores x: flies straight forward to its pixel's row and lights up there, so the chevron is drawn in the wrong columns
-- The intern's version plus a stop at the right row, but no slide sideways.

function step()
  local me = plan()[id()]
  local x, y = pos()
  if y < me.y then
    move(0, 1)
  else
    light(me.r, me.g, me.b)
  end
end
