/**
 * 操作層の登録簿。ここに追加した action が
 * スラッシュコマンド / Components v2 のボタン / （将来の）MCP ツール すべての実体になる。
 */
import './join';
import './member';
import './promotion';
import './settings';
import './year';

export { getAction, listActions } from './registry';
export type { ActionContext, ActionResult, Actor, Reply } from './types';
export type { ActionErrorCode } from './error';
