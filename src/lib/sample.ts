export const SAMPLE_CSV = `to,amount,asset,memo
committee-account,0.00001,BTS,格式示例：账户名。提交前请改成真实收款账户
1.2.0,0.0001,CNY,"格式示例：账户编号。备注里可以有,逗号"
`;

export function downloadSample(): void {
  const blob = new Blob([`\uFEFF${SAMPLE_CSV}`], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = 'batch-transfer-sample.csv';
  document.body.append(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}
