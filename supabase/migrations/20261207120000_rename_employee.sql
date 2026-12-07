-- Rename a team member everywhere their name is stored (e.g. a last-name change in Rippling).
-- The app keys every per-person record by the exact Rippling full name, so without this a
-- name change splits someone into a "new" and a "former" person and strands their settings.
-- Mirrors lib/employeeRename.ts (the in-memory version) — keep the two in step.
--
-- Called only by the server (/api/admin/rename-employee, after checking the caller is an
-- admin) with the service role. dry_run = true reports what would change without writing.
-- Runs as one statement, so it either all applies or none of it does.

-- The actuals key with old_name swapped for new_name, or null when the key isn't about old_name:
-- "Goal::Name" individual slots (and their __target__/__min__/__monthly_inactive__ meta keys),
-- and the "|Name" end of the inactive/prorate flags.
create or replace function private.scorecards_renamed_actual_key(key text, old_name text, new_name text)
returns text
language sql
immutable
set search_path = public
as $$
  select case
    when right(key, length(old_name) + 2) = '::' || old_name
      or (right(key, length(old_name) + 1) = '|' || old_name
          and key ~ '^__(inactive_month|inactive_from|prorate_day|prorate_qday)__\|')
      then substr(key, 1, length(key) - length(old_name)) || new_name
    else null
  end;
$$;

create or replace function public.scorecards_rename_employee(old_name text, new_name text, dry_run boolean default true)
returns jsonb
language plpgsql
set search_path = public, private
as $$
declare
  blocking text[] := '{}';
  counts jsonb;
  replaced integer := 0;
  r record;
begin
  old_name := btrim(regexp_replace(coalesce(old_name, ''), '\s+', ' ', 'g'));
  new_name := btrim(regexp_replace(coalesce(new_name, ''), '\s+', ' ', 'g'));
  if old_name = '' or new_name = '' then raise exception 'Both names are required.'; end if;
  if old_name = new_name then raise exception 'The new name is the same as the current name.'; end if;
  if new_name ~ '\||::' then raise exception 'Names can''t contain "|" or "::".'; end if;

  -- Both names present for the same period looks like two different people: change nothing.
  for r in
    select distinct a.period from rippling_employees a
    join rippling_employees b on b.period = a.period and b.full_name = new_name
    where a.full_name = old_name order by 1
  loop
    blocking := blocking || format('Both names are in the %s Rippling upload.', r.period);
  end loop;
  for r in
    select distinct a.period from manual_employees a
    join manual_employees b on b.period = a.period and b.full_name = new_name
    where a.full_name = old_name order by 1
  loop
    blocking := blocking || format('Both names were added by hand for %s.', r.period);
  end loop;
  for r in
    select distinct a.scorecard_month from scorecards a
    join scorecards b on b.scorecard_month = a.scorecard_month and b.employee_name = new_name
    where a.employee_name = old_name order by 1
  loop
    blocking := blocking || format('Both names have a %s scorecard.', r.scorecard_month);
  end loop;

  -- Rows that already exist under the new name win; the old name's duplicate is dropped.
  select
    (select count(*) from goal_assignments a where a.employee_name = old_name
       and exists (select 1 from goal_assignments b where b.employee_name = new_name and b.goal_id = a.goal_id and b.start_month = a.start_month))
    + (select count(*) from employee_scorecard_settings a where a.employee_name = old_name
       and exists (select 1 from employee_scorecard_settings b where b.employee_name = new_name and b.period_type = a.period_type))
    + (select count(*) from employee_overrides a where a.employee_name = old_name
       and exists (select 1 from employee_overrides b where b.employee_name = new_name))
    + (select count(*) from actuals a
       where private.scorecards_renamed_actual_key(a.goal_name, old_name, new_name) is not null
         and exists (select 1 from actuals b where b.period = a.period and b.goal_tier = a.goal_tier
           and b.location is not distinct from a.location and b.department is not distinct from a.department
           and b.goal_name = private.scorecards_renamed_actual_key(a.goal_name, old_name, new_name)))
  into replaced;

  counts := jsonb_build_object(
    'rippling', (select count(*) from rippling_employees where full_name = old_name),
    'manualEmployees', (select count(*) from manual_employees where full_name = old_name),
    'scorecards', (select count(*) from scorecards where employee_name = old_name),
    'goals', (select count(*) from goals_bank where employee_name = old_name),
    'goalAssignments', (select count(*) from goal_assignments a where a.employee_name = old_name
       and not exists (select 1 from goal_assignments b where b.employee_name = new_name and b.goal_id = a.goal_id and b.start_month = a.start_month)),
    'scorecardSettings', (select count(*) from employee_scorecard_settings a where a.employee_name = old_name
       and not exists (select 1 from employee_scorecard_settings b where b.employee_name = new_name and b.period_type = a.period_type)),
    'overrides', (select count(*) from employee_overrides a where a.employee_name = old_name
       and not exists (select 1 from employee_overrides b where b.employee_name = new_name)),
    'actuals', (select count(*) from actuals a
       where private.scorecards_renamed_actual_key(a.goal_name, old_name, new_name) is not null
         and not exists (select 1 from actuals b where b.period = a.period and b.goal_tier = a.goal_tier
           and b.location is not distinct from a.location and b.department is not distinct from a.department
           and b.goal_name = private.scorecards_renamed_actual_key(a.goal_name, old_name, new_name))),
    'managerReferences',
      (select count(*) from rippling_employees where manager = old_name)
      + (select count(*) from manual_employees where manager = old_name)
      + (select count(*) from scorecards where manager = old_name)
      + (select count(*) from employee_overrides where manager_name = old_name),
    'users', (select count(*) from manager_profiles where linked_employee_name = old_name)
  );

  if dry_run or cardinality(blocking) > 0 then
    return jsonb_build_object('counts', counts, 'replaced', replaced, 'blocking', to_jsonb(blocking), 'applied', false);
  end if;

  update rippling_employees set full_name = new_name where full_name = old_name;
  update rippling_employees set manager = new_name where manager = old_name;
  update manual_employees set full_name = new_name where full_name = old_name;
  update manual_employees set manager = new_name where manager = old_name;
  update scorecards set employee_name = new_name where employee_name = old_name;
  update scorecards set manager = new_name where manager = old_name;
  update goals_bank set employee_name = new_name where employee_name = old_name;

  delete from goal_assignments a where a.employee_name = old_name
    and exists (select 1 from goal_assignments b where b.employee_name = new_name and b.goal_id = a.goal_id and b.start_month = a.start_month);
  update goal_assignments set employee_name = new_name where employee_name = old_name;

  delete from employee_scorecard_settings a where a.employee_name = old_name
    and exists (select 1 from employee_scorecard_settings b where b.employee_name = new_name and b.period_type = a.period_type);
  update employee_scorecard_settings set employee_name = new_name where employee_name = old_name;

  delete from employee_overrides a where a.employee_name = old_name
    and exists (select 1 from employee_overrides b where b.employee_name = new_name);
  update employee_overrides set employee_name = new_name where employee_name = old_name;
  update employee_overrides set manager_name = new_name where manager_name = old_name;

  delete from actuals a
  where private.scorecards_renamed_actual_key(a.goal_name, old_name, new_name) is not null
    and exists (select 1 from actuals b where b.period = a.period and b.goal_tier = a.goal_tier
      and b.location is not distinct from a.location and b.department is not distinct from a.department
      and b.goal_name = private.scorecards_renamed_actual_key(a.goal_name, old_name, new_name));
  update actuals
  set goal_name = private.scorecards_renamed_actual_key(goal_name, old_name, new_name)
  where private.scorecards_renamed_actual_key(goal_name, old_name, new_name) is not null;

  -- Relink app users, keeping the old name as an alternate name (Historical Data, the review
  -- feed and the reporting tree all honour it).
  update manager_profiles
  set linked_employee_name = new_name,
      linked_name_aliases = array_append(array_remove(array_remove(coalesce(linked_name_aliases, '{}'), new_name), old_name), old_name),
      full_name = case when full_name = old_name then new_name else full_name end
  where linked_employee_name = old_name;

  return jsonb_build_object('counts', counts, 'replaced', replaced, 'blocking', to_jsonb(blocking), 'applied', true);
end;
$$;

grant usage on schema private to service_role;
revoke execute on function public.scorecards_rename_employee(text, text, boolean) from public, anon, authenticated;
grant execute on function public.scorecards_rename_employee(text, text, boolean) to service_role;
revoke execute on function private.scorecards_renamed_actual_key(text, text, text) from public, anon, authenticated;
grant execute on function private.scorecards_renamed_actual_key(text, text, text) to service_role;
