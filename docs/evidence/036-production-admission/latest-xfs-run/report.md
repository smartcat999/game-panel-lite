# Real Linux XFS + FICLONE CoW Acceptance

Run: rc-20261115T151139-c2cbff07fb56

Host: smartcat-um773-se

| Check | Result |
| --- | --- |
| xfs.mount_and_provider_ready | passed |
| xfs.kernel_edquot_and_full_quota_stable | passed |
| xfs.project_pool_exhaustion_fail_closed | passed |
| xfs.shrink_withheld_while_charged_above_target | passed |
| xfs.shrink_settled_on_disk_after_reclaim | passed |
| xfs.shrink_account_conservation | passed |
| xfs.delete_reclaims_kernel_quota_and_pool | passed |
| xfs.reclaimed_project_id_reused | passed |
| cow.blobcache_to_workspaces_shared_extents | passed |
| cow.mutation_isolated_from_cache_and_peer | passed |
| cow.require_reflink_fail_closed_on_ext4 | passed |
| bench.16x64Mi_ficlone_vs_copy | passed |
| xfs.alpine322_container_xfs_quota_sys_admin | passed |
| cleanup.api404_docker_absent_uid_workdirs_absent | passed |
| cleanup.no_closed_or_404_before_real_cleanup | passed |
| cleanup.final_account_conservation | passed |
| cleanup.zero_current_accounts_ports | passed |

Selected evidence and exact observations are in report.json.

Cleanup: {"passed": true, "errors": [], "fallback_removed_workloads": []}
