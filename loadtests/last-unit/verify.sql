-- Phase 151: result of scenario (b). Run by run.sh:  psql "$DATABASE_URL" -v shop=<shop id> -v variant=<variant id> -f verify.sql
-- Pass when exactly_one_won and never_negative are both t: with 100 clients after ONE unit, exactly one took it and the stock never went below zero.
-- (The database also refuses a negative stock by itself: constraints inventory_levels_reserved_within_on_hand and on_hand >= 0.)
select on_hand, reserved, available,
       (on_hand = 1 and reserved = 1) as exactly_one_won,
       (available >= 0 and reserved >= 0 and reserved <= on_hand) as never_negative
from public.inventory_levels
where shop_id = :'shop' and variant_id = :'variant';
