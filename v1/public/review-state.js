// Shared by the browser and the server. Contains no reference answers.
export const states = {open:'待确认', confirmed:'已确认', blank:'确认未答', hold:'待核', excluded:'已排除'};
export const fields = ['stem','max','answer'];
export const changed = row => fields.some(k => row[k] !== row.original[k]);
export const conflict = row => row.stem!==row.original.stem || row.max!==row.original.max;
export const risk = row => conflict(row) ? '题干或满分与原题冲突，请还原或保留待核。' : row.issue || (row.kind === 'multi' ? '多选须逐项核对' : changed(row) ? '修订后须单独确认' : '');
export const eligible = row => !row.blocked && !row.missing && row.state === 'open' && !risk(row) && !!row.answer;
export function counts(rows) {
  const included = rows.filter(x => x.state !== 'excluded');
  const count = state => included.filter(x => x.state === state).length;
  return {total:included.length, matched:included.filter(x => !x.missing && !x.blocked).length,
    open:count('open'), ready:count('confirmed')+count('blank'), hold:count('hold'), excluded:rows.length-included.length};
}
