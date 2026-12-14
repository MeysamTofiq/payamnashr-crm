import { createHash, randomUUID } from 'node:crypto';
import { Binary } from 'mongodb';
import type { IdentityService } from '../identity/service';
import type { IdentityContext } from '../identity/types';
import { canRecord } from '../identity/permissions';
import { ApplicationError } from '../runtime/http';
import { readSpreadsheet, type Spreadsheet, type SpreadsheetSheet, cellCoordinates } from '../files/xlsx';
import type { DefinitionHead } from '../metadata/service';
import type { FormDefinition } from './schema';
import { calculateCell } from './formula';
interface CalculationTemplate { _id: string; tenantId: string; ownerId: string; checksum: string; file: Binary; workbook: Spreadsheet; createdAt: Date }
export async function uploadCalculationTemplate(identity: IdentityService, context: IdentityContext, buffer: Buffer, requestId: string) {
  if (!['configuration.form', 'configuration.form.personal'].some((resource) => canRecord(context.principal, resource, 'configure', { _id: 'new', ownerId: context.user._id, tenantId: context.principal.tenantId })))
    throw new ApplicationError('FORBIDDEN', 403, 'ساخت قالب محاسبه مجاز نیست');
  await identity.budget('calculation.upload', context.user._id, 10, 60000);
  if (buffer.length > 512 * 1024) throw new ApplicationError('BODY_TOO_LARGE', 413, 'حداکثر حجم قالب محاسبه ۵۱۲ کیلوبایت است');
  const workbook = await readSpreadsheet(buffer);
  if (workbook.sheets.length !== 1) throw new ApplicationError('INVALID_WORKBOOK', 400, 'قالب محاسبه باید یک برگه داشته باشد');
  const template: CalculationTemplate = { _id: randomUUID(), tenantId: context.user.tenantId, ownerId: context.user._id, file: new Binary(buffer),
    workbook, checksum: createHash('sha256').update(buffer).digest('hex'), createdAt: identity.now() };
  await identity.transaction(async (session) => {
    await identity.db.collection<CalculationTemplate>('calculation_templates').insertOne(template, { session });
    await identity.audit(context.user.tenantId, context.user._id, 'calculation.templateUploaded', template._id, requestId, ['checksum'], session);
  });
  return { id: template._id, checksum: template.checksum, sheet: workbook.sheets[0]!.name,
    cells: Object.keys(workbook.sheets[0]!.cells), names: Object.keys(workbook.names), supportedFunctions: ['SUM', 'ROUND'], rounding: 'half-up' };
}
function location(template: CalculationTemplate, value: string) {
  const named = template.workbook.names[value];
  if (named) { if (named.sheet !== template.workbook.sheets[0]!.name) throw new ApplicationError('INVALID_MAPPING', 400, 'محدوده به برگه‌ی دیگری اشاره می‌کند'); return named.cell; }
  cellCoordinates(value); return value;
}
async function templateFor(identity: IdentityService, tenantId: string, templateId: string) {
  const template = await identity.db.collection<CalculationTemplate>('calculation_templates').findOne({ _id: templateId, tenantId });
  if (!template) throw new ApplicationError('INVALID_MAPPING', 400, 'قالب محاسبه پیدا نشد');
  return template;
}
export async function validateCalculation(identity: IdentityService, head: DefinitionHead, form: FormDefinition) {
  const calculation = form.calculation; if (!calculation) return;
  const template = await templateFor(identity, head.tenantId, calculation.templateId);
  if (template.ownerId !== head.ownerId) throw new ApplicationError('FORBIDDEN', 403, 'قالب باید متعلق به مالک فرم باشد');
  const output = location(template, calculation.outputLocation), inputs = calculation.inputs.map((input) => location(template, input.location));
  if (!template.workbook.sheets[0]!.cells[output]?.formula || inputs.includes(output) || new Set(inputs).size !== inputs.length)
    throw new ApplicationError('INVALID_MAPPING', 400, 'خروجی باید سلول فرمول‌دار و جدا از ورودی‌های یکتا باشد');
  // Structural dry-run; preview with actual input remains required because division by zero may be data-dependent.
  calculateCell(template.workbook.sheets[0]!, output, Object.fromEntries(inputs.map((input) => [input, '1'])), calculation.precision);
}
export async function calculateForm(identity: IdentityService, tenantId: string, form: FormDefinition, data: Readonly<Record<string, unknown>>) {
  const calculation = form.calculation; if (!calculation) return null;
  const template = await templateFor(identity, tenantId, calculation.templateId), sheet: SpreadsheetSheet = template.workbook.sheets[0]!;
  const inputs = Object.create(null) as Record<string, string>;
  for (const input of calculation.inputs) {
    const value = data[input.fieldKey];
    if (typeof value !== 'string' && typeof value !== 'number') throw new ApplicationError('INVALID_CALCULATION_INPUT', 400, 'ورودی عددی محاسبه کامل نیست');
    inputs[location(template, input.location)] = String(value);
  }
  return { fieldKey: calculation.outputField, value: calculateCell(sheet, location(template, calculation.outputLocation), inputs, calculation.precision),
    templateId: template._id, checksum: template.checksum, rounding: calculation.rounding, calculatedAt: identity.now() };
}
