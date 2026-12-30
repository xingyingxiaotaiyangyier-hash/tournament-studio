declare global {
  interface Window {
    TournamentFiles?: { start(): boolean; append(text: string): boolean; save(name: string): void };
    tournamentBack?: () => boolean;
  }
}

export function downloadJson(name: string, text: string) {
  const files = window.TournamentFiles;
  if (files) {
    if (!files.start()) throw new Error('请先完成上一次保存');
    for (let start = 0; start < text.length;) {
      let end = Math.min(start + 65536, text.length);
      if (end < text.length && /[\uD800-\uDBFF]/.test(text[end - 1]!)) end--;
      if (!files.append(text.slice(start, end))) throw new Error('文件过大，请分别导出');
      start = end;
    }
    files.save(name);
    return;
  }
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
