-- Let managers deactivate/reactivate the scorecards of people who report to them, and set their
-- proration day.
--
-- These are stored in actuals as __meta__ rows keyed by employee, not by goal:
--   __inactive_month__|<YYYY-MM>|<employee>   (period __employee_settings__)
--   __inactive_from__|<employee>              (period __employee_settings__)
--   __prorate_day__|<employee>                (monthly period)
--   __prorate_qday__|<employee>               (quarter period)
-- scorecards_can_manage_actual only understood goal-keyed meta rows (__target__/__min__/
-- __monthly_inactive__ + "<tier>|<location>|<department>|<name>"), so it read these keys'
-- first part as a goal tier, matched nothing, and refused every manager write. Only admins
-- could save them.
--
-- Now a manager can write one of these rows when the employee in the key is in their reporting
-- tree (scorecards_manages_employee — the same check used for their reports' individual goals),
-- but not for themselves. Everything else is unchanged from 20261001120000.

-- Same signature, so the actuals policies (bound by OID) pick this up.
create or replace function private.scorecards_can_manage_actual(
  actual_goal_tier text,
  actual_location text,
  actual_department text,
  actual_goal_name text
)
returns boolean
language sql
stable
security definer
set search_path = public, auth
as $$
  select case
    when actual_goal_tier = '__meta__' and employee_key.target_name is not null then
      private.scorecards_current_role() = 'admin'
      or (
        private.scorecards_current_role() = 'manager'
        and private.scorecards_manages_employee(employee_key.target_name)
        and not exists (
          select 1
          from public.manager_profiles p
          where p.id = auth.uid()
            and (
              p.linked_employee_name = employee_key.target_name
              or employee_key.target_name = any (coalesce(p.linked_name_aliases, '{}'::text[]))
            )
        )
      )
    when actual_goal_tier = '__meta__' then
      private.scorecards_can_manage_scope(
        private.scorecards_meta_part(actual_goal_name, 1),
        private.scorecards_meta_part(actual_goal_name, 2),
        private.scorecards_meta_part(actual_goal_name, 3)
      )
      or (
        private.scorecards_current_role() = 'manager'
        and private.scorecards_meta_part(actual_goal_name, 1) = 'individual'
        and position('::' in coalesce(private.scorecards_meta_part(actual_goal_name, 4), '')) > 0
        and private.scorecards_manages_employee(split_part(private.scorecards_meta_part(actual_goal_name, 4), '::', 2))
      )
    else
      private.scorecards_can_manage_scope(actual_goal_tier, actual_location, actual_department)
      or (
        private.scorecards_current_role() = 'manager'
        and actual_goal_tier = 'individual'
        and position('::' in coalesce(actual_goal_name, '')) > 0
        and private.scorecards_manages_employee(split_part(actual_goal_name, '::', 2))
      )
  end
  from (
    -- The employee named in an employee-keyed meta row, or null for any other row.
    select nullif(
      case
        when coalesce(actual_goal_name, '') ~ '^__(inactive_month__\|[^|]*|inactive_from__|prorate_day__|prorate_qday__)\|'
          then regexp_replace(actual_goal_name, '^__(inactive_month__\|[^|]*|inactive_from__|prorate_day__|prorate_qday__)\|', '')
      end,
      ''
    ) as target_name
  ) as employee_key;
$$;

revoke execute on function private.scorecards_can_manage_actual(text, text, text, text) from public, anon;
grant execute on function private.scorecards_can_manage_actual(text, text, text, text) to authenticated;
