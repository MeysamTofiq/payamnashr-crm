import test from 'node:test';
import assert from 'node:assert/strict';
import { fixtureArchive, workbookFiles } from '../helpers/xlsx-fixture';
import { readSpreadsheet } from '../../src/files/xlsx';
import { parseImport } from '../../src/imports/parse';

test('XLSX import reads fixed values and rejects formulas, active content, external links and XML entities', async () => {
  assert.deepEqual(await parseImport(fixtureArchive(workbookFiles), 'xlsx'), { headers: ['name'], rows: [['value']] });
  const variants = [
    { ...workbookFiles, 'xl/vbaProject.bin': 'macro' },
    { ...workbookFiles, 'xl/_rels/workbook.xml.rels': '<Relationships><Relationship Id="r1" Target="https://example.com" TargetMode="External"/></Relationships>' },
    { ...workbookFiles, 'xl/workbook.xml': '<!DOCTYPE x [<!ENTITY bad SYSTEM "file:///secret">]><workbook>&bad;</workbook>' },
    { ...workbookFiles, 'xl/worksheets/sheet1.xml': '<worksheet><c r="A10001"><v>1</v></c></worksheet>' },
    { ...workbookFiles, 'xl/worksheets/sheet1.xml': '<worksheet><c r="A1"><v>1</v></c><c r="A1"><v>2</v></c></worksheet>' },
  ];
  for (const files of variants) await assert.rejects(readSpreadsheet(fixtureArchive(files)), { code: 'INVALID_WORKBOOK' });
  const formula = { ...workbookFiles, 'xl/worksheets/sheet1.xml': workbookFiles['xl/worksheets/sheet1.xml'].replace('<t>value</t>', '<t>value</t>').replace('<c r="A2" t="inlineStr"><is><t>value</t></is></c>', '<c r="A2"><f>1+1</f><v>999</v></c>') };
  await assert.rejects(parseImport(fixtureArchive(formula), 'xlsx'), { code: 'INVALID_IMPORT_FILE' });
});
