-- First light
-- Every drone runs this same program. step() runs once per tick.
--
-- plan()[id()] is this drone's pixel: {x=, y=, r=, g=, b=}
-- pos() returns x, y. y grows forward, away from the launch pad (y = 0).

function step()
  local me = plan()[id()]
  local x, y = pos()
  light(me.r, me.g, me.b)
  if y < me.y then
    move(0, 1) -- fly one cell forward
  end
  -- TODO: not every pixel is straight ahead of the pad.
end
