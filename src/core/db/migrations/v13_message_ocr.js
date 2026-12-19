import { rows } from '../validation.js';

// v13：图片题面的自动转写独立保存。它属于发送后才生成的 OCR，
// 不再和用户自己输入的文字挤在同一个 content 字段里，也不再轻易被后续保存覆盖。
export function migrateV13(db) {
  const columns = new Set(rows(db, 'PRAGMA table_info(message)').map((column) => column.name));
  if (!columns.has('ocr_text')) db.run('ALTER TABLE message ADD COLUMN ocr_text TEXT');
  db.run('PRAGMA user_version=13');
}
