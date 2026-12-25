# Real Docker acceptance

Run: rc-20261115T084926-3221715d76a3

Host: smartcat-um773-se

| Check | Result |
| --- | --- |
| bootstrap.real_session_tenant_runtime_node | passed |
| create.persisted_intent | passed |
| create.active_approved_real_running | passed |
| create.real_cpu_memory_cgroups | passed |
| create.approved_tcp_udp_loopback_echo | passed |
| create.account_conservation_and_single_grants | passed |
| state.stopped_holds_resources_and_ports | passed |
| state.container_immutable_id_preserved | passed |
| state.data_marker_preserved | passed |
| state.writable_tmp_marker_preserved | passed |
| state.start_holds_same_binding | passed |
| state.resumed_approved_echo | passed |
| state.account_conservation | passed |
| resize.running_grow.both_budgets_before_execution | passed |
| resize.running_grow.matching_observation_settles_both_domains | passed |
| resize.running_grow.ports_retained | passed |
| resize.running_grow.binding_preserved | passed |
| resize.running_grow.docker_limits | passed |
| resize.running_grow.real_cgroup_limits | passed |
| resize.running_grow.data_marker_preserved | passed |
| resize.running_grow.account_conservation | passed |
| resize.running_shrink.both_budgets_before_execution | passed |
| resize.running_shrink.matching_observation_settles_both_domains | passed |
| resize.running_shrink.ports_retained | passed |
| resize.running_shrink.binding_preserved | passed |
| resize.running_shrink.docker_limits | passed |
| resize.running_shrink.real_cgroup_limits | passed |
| resize.running_shrink.data_marker_preserved | passed |
| resize.running_shrink.account_conservation | passed |
| resize.stopped.both_budgets_before_execution | passed |
| resize.stopped.matching_observation_settles_both_domains | passed |
| resize.stopped.ports_retained | passed |
| resize.stopped.binding_preserved | passed |
| resize.stopped.docker_limits | passed |
| resize.stopped.account_conservation | passed |
| resize.stopped.real_cgroup_after_start | passed |
| resize.stopped.data_marker_preserved | passed |
| resize.after_stopped_shrink.both_budgets_before_execution | passed |
| resize.after_stopped_shrink.matching_observation_settles_both_domains | passed |
| resize.after_stopped_shrink.ports_retained | passed |
| resize.after_stopped_shrink.binding_preserved | passed |
| resize.after_stopped_shrink.docker_limits | passed |
| resize.after_stopped_shrink.real_cgroup_limits | passed |
| resize.after_stopped_shrink.data_marker_preserved | passed |
| resize.after_stopped_shrink.account_conservation | passed |
| disk.file_ticket_hard_quota_32Mi | passed |
| disk.shrink_withheld_above_actual_usage | passed |
| disk.shrink_settles_after_reclaim | passed |
| disk.shrink_account_conservation | passed |
| disk.restore_32Mi.both_budgets_before_execution | passed |
| disk.restore_32Mi.matching_observation_settles_both_domains | passed |
| disk.restore_32Mi.ports_retained | passed |
| disk.restore_32Mi.binding_preserved | passed |
| disk.restore_32Mi.docker_limits | passed |
| disk.restore_32Mi.real_cgroup_limits | passed |
| disk.restore_32Mi.data_marker_preserved | passed |
| disk.restore_32Mi.account_conservation | passed |
| restart.apiserver.original_identity_and_current | passed |
| restart.apiserver.single_grants_and_conservation | passed |
| restart.postgres.original_identity_and_current | passed |
| restart.postgres.single_grants_and_conservation | passed |
| security.tenant_rbac_isolation | passed |
| security.node_restriction_isolation | passed |
| security.file_ticket_isolation | passed |
| capacity.quota_overcommit_denied | passed |
| capacity.quota_denial_conservation | passed |
| recovery.s3_backup_and_presigned_sha256 | passed |
| recovery.s3_restore_zero_loss | passed |
| recovery.backup_delete_refunds_quota | passed |
| recovery.backup_account_conservation | passed |
| recovery.direct_upload_zip_and_quota | passed |
| recovery.direct_upload_conservation | passed |
| recovery.backup_inspect_zip_and_reserved_strip | passed |
| recovery.mapped_restore_and_reserved_guard | passed |
| recovery.oversize_upload_s3_cleanup_and_refund | passed |
| recovery.direct_upload_final_conservation | passed |
| separation.audit_and_metering_exports | passed |
| separation.signed_webhook_notification | passed |
| interruption.controller.intent_without_early_grant | passed |
| interruption.controller.recovers_original_ids | passed |
| interruption.controller.created_workload_cleaned | passed |
| ports.contention_does_not_steal | passed |
| ports.owner_real_cleanup_before_closed | passed |
| ports.waiter_recovers_original_instance_allocation | passed |
| ports.recovered_fixed_port_real_echo | passed |
| interruption.agent_delete.no_refund_before_destroy | passed |
| interruption.agent_delete.destroy_workdir_then_closed | passed |
| ports.same_tcp_target_multiple_published_ports | passed |
| cleanup.api404_docker_absent_uid_workdirs_absent | passed |
| cleanup.no_closed_or_404_before_real_cleanup | passed |
| cleanup.final_account_conservation | passed |
| cleanup.zero_current_accounts_ports | passed |

Selected evidence and exact observations are in report.json.

Cleanup: {"passed": true, "errors": [], "fallback_removed_workloads": []}
