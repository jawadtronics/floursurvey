-- New role: Zone Manager. Can only ADD districts and zones — nothing else.
-- (An enum value must be committed before it can be used, hence two files.)
alter type user_role add value if not exists 'zone_manager';
