import { fetchManualCover } from './manual-cover.js';

export function createCoverLinkEditor(dialog, saveCover) {
  const get = id => dialog.querySelector('#' + id);
  const form = get('cover-link-form'), input = get('cover-link-url');
  const preview = get('cover-link-preview'), save = get('cover-link-save'), remove = get('cover-link-remove');
  const figure = get('cover-link-figure'), image = get('cover-link-image'), caption = get('cover-link-caption');
  const status = get('cover-link-status');
  let selection = null, saved = null, draft = null, fetchJob = null, saving = false;

  function message(value = '', error = false) {
    status.textContent = value;
    status.dataset.error = String(error);
  }

  function paint() {
    input.disabled = saving;
    preview.disabled = saving || Boolean(fetchJob) || !input.value.trim();
    save.disabled = saving || Boolean(fetchJob) || !draft;
    remove.disabled = saving;
    remove.hidden = !saved;
    const picture = draft || saved;
    figure.hidden = !picture;
    if (picture) {
      if (image.getAttribute('src') !== picture.data) image.src = picture.data;
      caption.textContent = draft ? '저장할 커버' : '현재 커버';
    } else image.removeAttribute('src');
  }

  function reset() {
    fetchJob?.abort();
    fetchJob = null;
    draft = null;
    input.value = saved?.url || '';
    message();
    paint();
  }

  function sync(review) {
    const moved = selection?.id !== review?.id || selection?.blob !== review?.blob;
    const cover = review?.manualCover || null;
    if (moved) selection = review ? {id:review.id, blob:review.blob} : null;
    if (moved || cover !== saved) {
      saved = cover;
      reset();
    }
  }

  input.addEventListener('input', () => {
    fetchJob?.abort();
    fetchJob = null;
    draft = null;
    message();
    paint();
  });

  form.onsubmit = async event => {
    event.preventDefault();
    if (!selection || preview.disabled) return;
    const job = new AbortController();
    fetchJob = job;
    message('이미지를 불러오는 중이에요.');
    paint();
    try {
      const result = await fetchManualCover(input.value.trim(), {signal:job.signal});
      if (fetchJob !== job) return;
      draft = result;
      message();
    } catch (error) {
      if (fetchJob !== job) return;
      draft = null;
      message(error.message || '이미지를 열 수 없어요. 이미지 주소를 확인해 주세요.', true);
    } finally {
      if (fetchJob === job) { fetchJob = null; paint(); }
    }
  };

  async function apply(record) {
    if (!selection || saving) return;
    const target = selection;
    saving = true;
    message('저장 중이에요.');
    paint();
    try {
      await saveCover(target, record);
      if (selection === target && dialog.open) {
        reset();
        message(record ? '이 곡의 커버로 저장했습니다.' : '자동 커버로 돌아왔습니다.');
      }
    } catch (error) {
      if (selection === target && dialog.open) message(error.message || '커버를 저장하지 못했어요.', true);
    } finally {
      saving = false;
      paint();
    }
  }

  save.onclick = () => { if (draft) void apply(draft); };
  remove.onclick = () => { if (saved) void apply(null); };
  dialog.addEventListener('close', () => { if (!dialog.open) reset(); });
  return {sync};
}
