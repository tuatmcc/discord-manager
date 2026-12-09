/**
 * 入部申請の承認後に走る action id。
 *
 * Web フォーム（dashboard）も Discord のコマンドも、承認待ちはこの id で積む。
 * guild-agent（DO）からも参照するので、actions 側に依存しないここに置く。
 */
export const REGISTER_EXECUTE_ACTION_ID = 'member.register.execute';
