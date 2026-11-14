-- TTL 清理、增量查询与 LRU 淘汰索引；IF NOT EXISTS 保证可重复执行。
-- 注意：便签表在 0003_workbench.sql 中实际名为 user_memos。

CREATE INDEX IF NOT EXISTS idx_oauth_states_expires ON oauth_states (expires_at);
CREATE INDEX IF NOT EXISTS idx_login_codes_expires ON login_codes (expires_at);
CREATE INDEX IF NOT EXISTS idx_user_memos_delta ON user_memos (user_id, updated_at);
CREATE INDEX IF NOT EXISTS idx_metadata_cache_stale_touched ON metadata_cache (stale_until, touched_at);
CREATE INDEX IF NOT EXISTS idx_metadata_cache_touched ON metadata_cache (touched_at);
CREATE INDEX IF NOT EXISTS idx_metadata_limits_reset ON metadata_limits (reset_at);
CREATE INDEX IF NOT EXISTS idx_metadata_operations_expires ON metadata_operations (expires_at);
