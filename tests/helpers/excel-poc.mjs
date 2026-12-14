import ExcelJS from 'exceljs';

export async function fixtureWorkbook(formula = 'ROUND((A1*A2+A3)*(1-A4),0)') {
  const book = new ExcelJS.Workbook();
  const sheet = book.addWorksheet('Calculation');
  sheet.getCell('A12').value = { formula, result: 999 }; // A stale cached value must never be trusted.
  return Buffer.from(await book.xlsx.writeBuffer());
}
