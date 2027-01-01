-- New role. Must be committed on its own before anything can use it.
alter type user_role add value if not exists 'tandoor_adder';
