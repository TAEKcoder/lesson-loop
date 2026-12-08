import { bindDesktopTools } from './desktop-tools.js';
import { bindSidebarLayout } from './sidebar-layout.js';
import { startGuidedTour } from './guided-tour.js';
import { AUX_INTERVAL_MS, createAuxStandby } from './aux-standby.js';
import { bindInteractionMotion, revealWeekSelection, changeDialogPanel } from './interaction-motion.js';
import { createViewMotion } from './view-motion.js';
import { createPlayerModeMotion } from './player-mode-motion.js';
import { createShortcutFeedback } from './shortcut-feedback.js';
import { bindPlaybackSpace, bindLessonShortcuts, volumeStep } from './playback-shortcut.js';
import { createMiniPlayer } from './mini-player.js';
import { createYouTubeImport } from './youtube-import.js';
import { createFadeMonitor } from './fade-monitor.js';
import { musicOutputSection, monitorMusicOutput, monitorAuxOutput } from './music-output-meter.js';
import { createClassHome } from './class-home.js';
import { createWaveTrim } from './wave-trim.js';
import { createLessonPractice } from './lesson-practice-ui.js';
import { createWaveformSampler, paintWaveformBar } from './waveform-bars.js';
import { openClassManager } from './class-management.js';
import { groupClassesByDay, schedulePickerValues } from './class-schedule.js';
import { openMaterialImport, readManualWeeks, formatWeekField, enableWeekTimeShortcuts } from './material-import-dialog.js';
import { readTrackIdentity, readAlbumArt } from './track-identity.js';
import { findOnlineCover } from './online-cover.js';
import { createAlbumCoverDisplay } from './album-cover-display.js';
import { createCoverLinkEditor } from './cover-link-editor.js';
import { commitMaterialImport } from './material-import-store.js';
import AudioEngine from './audio-engine.js?v=1.7.53';
import { prepareAudioForPlayback } from './audio-source.js';
import { getWeekStopMarkers, selectWeekStopMarker, moveWeekStopMarker, removeWeekStopMarker } from './week-markers.js';
import { renderWeekGrid } from './week-attendance.js';
import { bindMarkerGestures } from './marker-gestures.js';
import { effectivePlaybackRange, effectiveLessonStop, effectiveLessonPracticeRange, lessonPracticeParts, lessonPracticeMarkers, nextWarmup, rangesBeyondDuration } from './playback-plan.js';
import { analyzeSilence } from './silence-analysis.js';
import { WarmupQueue } from './warmup-controller.js';
import { loadTestTrack, TEST_TRACK_FILE_NAMES } from './test-track.js';
import { readWeekRecords, parseWeekRecord, mergeWeekRecordFields, normalizeLibrary, allLibraryTracks, getTrackVolumePercent, validateBackup, reconcileWeekStops, updateFilenameTitle, repairFilenameTitles, sameSourceRecording, setTrackSource } from './library-model.js';
import { pendingRepeatKey, readLibrary, saveLibrary, withStoredWeekRecords, withStoredTrackSettings, getAudio, putAudio, deleteAudio, restoreLibrary, parseTime, formatTime, inspectAudio, hasDetailedWaveform, makeWaveform } from './storage.js';
const $ = (id) => document.getElementById(id);
// Share the four original week cards (including a partially edited time) across window sizes.
const wideWeeks=window.matchMedia('(min-width:1101px) and (min-height:501px), (min-width:1441px)');
function placeWeekStrip(){
 const deck=$('player-deck'),rail=$('weeks-section').parentElement;
 const main=deck.querySelector('.player-main'),divider=main.querySelector('.player-divider');
 const wide=wideWeeks.matches&&!$('player-card').classList.contains('is-empty-player')&&!$('weeks-section').classList.contains('hidden');
 const host=wide?main:deck, before=wide?divider.nextElementSibling:main;
 if(rail.parentElement===host)return;
 const field=rail.contains(document.activeElement)?document.activeElement:null;
 const cursor=typeof field?.selectionStart==='number' ? [field.selectionStart,field.selectionEnd,field.selectionDirection] : null;
 const draft=field?.matches('.week-time-inline input') ? field.value : null;
 host.insertBefore(rail,before);
 if(field?.isConnected){
   if(draft!==null)field.value=draft;
   field.focus({preventScroll:true});
   if(cursor)field.setSelectionRange(...cursor);
 }
}
wideWeeks.addEventListener('change',placeWeekStrip);
const desktopTools=bindDesktopTools(document,()=>isWarmup());
const sampleDeckWaveform=createWaveformSampler();
const waveVolume=$('wave-track-volume');
const soundMixer=$('sound-mixer'),mixerButton=$('open-sound-mixer');
const mixerDock=$('compact-mixer-dock'),desktopMixerSlot=soundMixer.parentNode;
const compactMixer=window.matchMedia('(max-width:1100px), (max-height:500px) and (max-width:1440px)');
const nativeMixerPopover=typeof soundMixer.showPopover==='function';
function mixerIsOpen(){return compactMixer.matches&&soundMixer.dataset.expanded==='true';}
function foldSoundMixer(){
 soundMixer.removeAttribute('popover');delete soundMixer.dataset.expanded;
 mixerButton.setAttribute('aria-expanded','false');
}
function closeSoundMixer(){
 if(!mixerIsOpen())return;
 if(nativeMixerPopover&&soundMixer.matches(':popover-open'))soundMixer.hidePopover();
 foldSoundMixer();mixerButton.focus({preventScroll:true});
}
function fitSoundMixer(){
 if(nativeMixerPopover&&soundMixer.matches(':popover-open'))soundMixer.hidePopover();
 foldSoundMixer();
 // Move the same live controls; resize and expansion must never create a second gain setting.
 if(compactMixer.matches)mixerDock.prepend(soundMixer);
 else desktopMixerSlot.append(soundMixer);
}
fitSoundMixer();compactMixer.addEventListener('change',fitSoundMixer);
mixerButton.onclick=()=>{
 if(mixerIsOpen()){closeSoundMixer();return;}
 if(!compactMixer.matches)return;
 soundMixer.dataset.expanded='true';
 if(nativeMixerPopover){soundMixer.setAttribute('popover','auto');soundMixer.showPopover();}
 mixerButton.setAttribute('aria-expanded','true');$('close-sound-mixer').focus({preventScroll:true});
};
if(nativeMixerPopover){
 soundMixer.addEventListener('toggle',()=>{
   if(!soundMixer.matches(':popover-open')&&mixerIsOpen())foldSoundMixer();
 });
}else{
 document.addEventListener('pointerdown',e=>{if(mixerIsOpen()&&!soundMixer.contains(e.target)&&!mixerButton.contains(e.target))closeSoundMixer();});
}
$('close-sound-mixer').addEventListener('click',event=>{event.preventDefault();closeSoundMixer();});
document.addEventListener('keydown',event=>{
 if(event.key==='Escape'&&mixerIsOpen()){event.preventDefault();closeSoundMixer();}
},true);
// The editor stays closed when its section is replaced by a modal, including on Safari.
soundMixer.addEventListener('click',event=>{
 if(mixerIsOpen()&&event.target.closest('button[aria-haspopup="dialog"]'))closeSoundMixer();
},true);
function syncMainSlider(input,percent){
 const text=Math.round(percent)+'%';
 if(input.style.getPropertyValue('--mixer-position')!==text)input.style.setProperty('--mixer-position',text);
 if(input.getAttribute('aria-valuetext')!==text)input.setAttribute('aria-valuetext',text);
}
let waveVolumeDrag=null, unsavedWaveVolume=null, keyVolumeTimer=null;
const wallClock=$('current-clock'), compactClock=$('compact-clock');
function renderWallClock(face,time=new Date().toTimeString().slice(0,8)){
 if(face.dateTime===time)return;
 face.dateTime=time;
 const hoursAndMinutes=time.slice(0,5);
 if(face.firstElementChild.textContent!==hoursAndMinutes)face.firstElementChild.textContent=hoursAndMinutes;
 face.lastElementChild.textContent=time.slice(5);
}
let wallClockTimer;
function updateWallClock(){
 clearTimeout(wallClockTimer);
 if(document.hidden)return;
 const now=new Date();
 const time=now.toTimeString().slice(0,8);
 renderAuxCountdown();
 renderWallClock(wallClock,time);
 renderWallClock(compactClock,time);
 wallClockTimer=setTimeout(updateWallClock,1000-now.getMilliseconds());
}
document.addEventListener('visibilitychange',updateWallClock);
window.addEventListener('pageshow',updateWallClock);
window.addEventListener('pagehide',()=>clearTimeout(wallClockTimer));

const sidebarLayout=bindSidebarLayout(document);
const compactTools=$('compact-tools');
compactTools.onclick=()=>{
 const expanded=compactTools.getAttribute('aria-expanded')!=='true';
 compactTools.setAttribute('aria-expanded',String(expanded));
 $('player-card').dataset.toolsOpen=String(expanded);
};
bindInteractionMotion(document);
const modeMotion=createPlayerModeMotion($('player-card'));
const showShortcut=createShortcutFeedback($('shortcut-feedback'));
let shortcutRevision=0,rateChoice=0,weekSelection=null;
function clearShortcut(){++shortcutRevision;showShortcut('');}
const paintFadeMonitor=createFadeMonitor($('fade-monitor'));
const coverLinkEditor=createCoverLinkEditor($('cover-review'),saveManualCover);
const albumCover=createAlbumCoverDisplay($('record-art'),readAlbumArt,findOnlineCover,drawWaveform,updateCoverReview);
let homeOpen=true,homeNeedsLoad=true,homeStop=Promise.resolve(),navigationId=0;
const classHome=createClassHome($('class-home'),(owner,id)=>selectTeacher(owner,id).catch(fail),
  day=>manageClass({creating:true,warmup:false,schedule:day?day+'요일':''}));
const viewMotion=createViewMotion($('class-home'),$('player-card'),outgoing=>{
 if(outgoing===$('class-home'))classHome.reset();
 else albumCover.clear();
});
let coverSource=null;
const icon = (name) => `<svg aria-hidden="true"><use href="#i-${name}"/></svg>`;
const esc = (value) => String(value ?? '').replace(/[&<>"']/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
// Each listed song opens one menu to edit its details, replace its audio or delete it.
const songMenuButton=(song,warmup)=>`<button type="button" class="icon-button song-menu-button" data-song-menu="${esc(song.id)}"${warmup?' data-song-warmup="true"':''} aria-haspopup="menu" aria-expanded="false" aria-label="${esc(song.title)} 곡 메뉴" title="곡 메뉴"><span aria-hidden="true">⋯</span></button>`;
const uid = () => crypto.randomUUID();
const weekSet = (pairs) => pairs.map(([start,end]) => ({start,end}));
const seedLibrary = () => ({version:1,selectedTeacher:'demo-eunsol',selectedTrack:'demo-midnight',selectedWeek:0,settings:{rate:1,volume:.8,fade:1,repeat:false},teachers:[
  {id:'demo-eunsol',name:'은솔',schedule:'화요일 오후 7:00',tracks:[{id:'demo-midnight',title:'Midnight Steps',artist:'Loop Lab',weeks:weekSet([[0,30],[30,44],[44,59],[59,74]])}]},
  {id:'demo-minu',name:'민우',schedule:'화요일 오후 8:00',tracks:[{id:'demo-rhythm',title:'Rhythm Garden',artist:'Day Studio',weeks:weekSet([[0,18],[13,35],[30,52],[47,61]])}]},
  {id:'demo-seoha',name:'서하',schedule:'월요일 오후 8:00',tracks:[{id:'demo-blue',title:'Blue Hour',artist:'Loop Lab',weeks:weekSet([[0,24],[24,45],[45,68],[68,90]])}]}
]});
function prepareLibrary(value){
 normalizeLibrary(value);
 value.settings={volume:.8,fade:1,...value.settings};
 value.warmupInitialized=true;
 // Remove only the untouched example left by older installations, never an imported or edited track.
 value.warmupTracks=value.warmupTracks.filter(song=>!(song.id==='demo-morning' && song.title==='Morning Motion' &&
   song.artist==='Loop Lab' && !song.hasAudio && !song.fileName && !song.expectedFile && !song.duration &&
   !song.titleEdited && !song.artistEdited && !song.trim?.start && song.trim?.end==null));
 value.selectedWarmupTrack=value.warmupTracks.find(s=>s.id===value.selectedWarmupTrack)?.id||value.warmupTracks[0]?.id||null;
 return value;
}
// Class names can coincide. Recognize the shipped IDs and untouched ranges, ignoring
// only practice audio that the app itself added. Never compare waveform or image data.
const sampleProfiles=new Map(seedLibrary().teachers.map(t=>[t.id,t]));
function isExampleClass(owner){
 const sample=sampleProfiles.get(owner.id);
 if(!sample || owner.name!==sample.name || owner.schedule!==sample.schedule || owner.weekRecords?.some(Boolean))return false;
 const ownTracks=owner.tracks.filter(s=>s.builtInPractice!==true);
 if(ownTracks.length!==1)return false;
 const song=ownTracks[0],original=sample.tracks[0];
 return song.id===original.id && song.title===original.title && song.artist===original.artist &&
   !song.hasAudio && !song.fileName && !song.expectedFile && !song.manualCover &&
   song.weeks?.length===original.weeks.length && song.weeks.every((w,i)=>
     w.start===original.weeks[i].start && w.end===original.weeks[i].end && !w.stopMarkers?.length && w.stopAt==null);
}
let library = prepareLibrary(seedLibrary());
let engine = new AudioEngine();
const auxStandby=createAuxStandby({onStatus:renderAuxStandbySetting,onPulse:renderAuxStandbySetting});
updateWallClock();
let activeTrackId = null, activeBlob = null, switching = 0, weekAction = 0, importMode = 'connect', sourceSwitching = false;
let saveChain = Promise.resolve(), saveRevision = 0, toastTimer, isImporting = false, restoring = false, persistenceOK = true;
let renderedSelection=null,previewingSelection=false;
let firstSourceResolved=false, emptyStageKey='', emptyFileTarget=null, emptyUploadPending=false, testTrackPending=false;
let renderFrame = 0,lastWavePixel=-1,seekPointer=null;
let warmupQueue, trimAnalysisAbort;
let lessonResumeAt=null,homePlayRequest=null;
// Only split times are saved. The chosen practice mode belongs to this open song/session.
let lessonPractice={trackId:null,mode:'normal',partIndex:0},practiceSelection=null,practiceRevision=0;
const waveTrim=createWaveTrim({
 wave:$('waveform-wrap'),toolbar:$('playback-state').parentElement,
 async onOpen(id){
  if(sourceSwitching||isImporting||restoring||practiceSelection||track()?.id!==id)return false;
  const request=switching;
  closeMarkerMenu();warmupQueue.cancel();
  const paused=await engine.pause();
  return paused && request===switching && track()?.id===id;
 },
 onSave:(id,trim)=>saveSongTrim(id,trim,true),onChange:()=>{syncWaveVolumeAvailability();drawWaveform();},onError:fail
});
const waveformJobs=new Map(), audioRevisions=new Map();
let materialSave=null;
function discardWaveformJob(id){
 waveformJobs.get(id)?.controller.abort();
 waveformJobs.delete(id);
}
function analyzeWaveform(song,blob){
 if(!blob||hasDetailedWaveform(song?.waveform)||!allLibraryTracks(library).includes(song))return;
 const id=song.id,revision=audioRevisions.get(id)||0;
 const current=waveformJobs.get(id);
 if(current?.revision===revision)return current.promise;
 const job={revision,controller:new AbortController()};
 waveformJobs.set(id,job);
 job.promise=makeWaveform(blob,job.controller.signal).then(async waveform=>{
   // A rejected format or oversized file keeps its legacy preview. Retry after replacement.
   if(!waveform)return;
   if(materialSave)await materialSave;
   if(waveformJobs.get(id)!==job || revision!==(audioRevisions.get(id)||0))return;
   const saved=allLibraryTracks(library).find(item=>item.id===id);
   if(!saved)return;
   saved.waveform=waveform;
   delete saved.peaks;
   waveformJobs.delete(id);
   if(track()?.id===id && !homeOpen)drawWaveform();
   await persist();
 });
 return job.promise;
}
const teacher = () => library.teachers.find(t => t.id === library.selectedTeacher) || library.teachers[0];
// The library's default selection is also used to seed the player on first launch.
const returnTeacher = () => library.teachers.find(t => t.id === library.lastLessonTeacherId);
const isWarmup = () => library.playbackMode==='warmup';
// A one-song list may wrap to itself, but there is no different song to label as next.
function upcomingWarmup(){
 if(!isWarmup() || !library.settings.warmupAutoNext)return null;
 const current=track()?.id, next=nextWarmup(library,current);
 return next?.id===current ? null : next;
}
const lessonTrack = () => teacher()?.tracks.find(t => t.id === library.selectedTrack) || teacher()?.tracks[0];
const track = () => isWarmup() ? library.warmupTracks.find(t=>t.id===library.selectedWarmupTrack)||library.warmupTracks[0] : lessonTrack();
const sourceDuration = (song=track()) => activeTrackId===song?.id&&engine.duration ? engine.duration : song?.duration||0;
const lessonPracticeMode = () => !isWarmup() && lessonPractice.trackId===lessonTrack()?.id ? lessonPractice.mode : 'normal';
const lessonPracticeActive = () => !isWarmup() && lessonPracticeMode()!=='free';
const plannedRange = () => isWarmup()?effectivePlaybackRange(track(),'warmup',library.selectedWeek,sourceDuration()):
  effectiveLessonPracticeRange(track(),library.selectedWeek,sourceDuration(),lessonPracticeMode(),lessonPractice.partIndex);
const week = () => {const p=plannedRange();return p.valid?{start:p.start,end:p.end}:isWarmup()?{start:track()?.trim?.start||0,end:track()?.trim?.end??null}:track()?.weeks[library.selectedWeek]||{start:0,end:null};};
// Week-only playback uses the full selected week. Its saved markers remain available.
// Moving an existing cue behind a running playhead can defer that edit until the next pass.
let deferredMarker=false;
let markerMenuTarget=null;
const weekOnlyEnabled = () => !isWarmup() && lessonPracticeMode()==='normal';
const currentLessonStop = () => isWarmup()||lessonPracticeMode()!=='free'?null:effectiveLessonStop(lessonTrack(),library.selectedWeek,sourceDuration());
const repeatEnabled = () => isWarmup() ? library.settings.warmupRepeat && !library.settings.warmupAutoNext : lessonPracticeActive();
const timeText = (s) => formatTime(s, Number(s) % 1 !== 0);
function resetLessonPractice(mode='normal'){
 ++practiceRevision;
 lessonPractice={trackId:isWarmup()?null:lessonTrack()?.id??null,mode,partIndex:0};
}
function selectLessonWeek(index){
 if(index!==library.selectedWeek && lessonPracticeMode()==='part'){
   lessonPractice.partIndex=0;
   if(!lessonPracticeParts(lessonTrack(),index,sourceDuration()).length)lessonPractice.mode='normal';
 }
 library.selectedWeek=index;
}
function readLessonPractice(){
 const song=lessonTrack(),duration=sourceDuration(song),weekIndex=library.selectedWeek;
 const weekRange=effectivePlaybackRange(song,'lesson',weekIndex,duration);
 const parts=lessonPracticeParts(song,weekIndex,duration);
 const ready=!!activeBlob && activeTrackId===song?.id && engine.duration>0;
 return {hidden:homeOpen||isWarmup()||!song,disabled:!ready||sourceSwitching||restoring||isImporting||
   !!practiceSelection||!!weekSelection||waveTrim.active||engine.rateChanging||engine.segmentEnding||
   ['loading','positioning','pausing','stopping','starting'].includes(engine.state),
   trackId:song?.id,recordingId:song?.recordingId,weekIndex,weekRange,parts,
   weekEnd:song?.weeks?.[weekIndex]?.practiceEnd??null,markers:lessonPracticeMarkers(song,weekIndex,duration),
   cuts:parts.slice(0,-1).map(part=>part.end),mode:lessonPracticeMode(),partIndex:lessonPractice.partIndex,
   range:plannedRange(),reviewRange:effectiveLessonPracticeRange(song,weekIndex,duration,'review'),position:engine.currentTime};
}
function practiceIsAvailable(){return !readLessonPractice().hidden && !readLessonPractice().disabled;}
function beginPracticeSelection(kind='edit'){
 let finish;
 const job={kind,revision:++practiceRevision,source:switching,navigation:navigationId,trackId:track()?.id,
   recordingId:track()?.recordingId,weekIndex:library.selectedWeek,completion:new Promise(resolve=>{finish=resolve;})};
 job.finish=finish;practiceSelection=job;
 renderControls();
 return job;
}
function practiceSelectionIsCurrent(job){
 return practiceSelection===job && job.revision===practiceRevision && job.source===switching &&
   job.navigation===navigationId && !homeOpen && !isWarmup() && track()?.id===job.trackId &&
   track()?.recordingId===job.recordingId && library.selectedWeek===job.weekIndex && !sourceSwitching;
}
function finishPracticeSelection(job){
 if(practiceSelection===job)practiceSelection=null;
 job.finish();
 if(!homeOpen){renderWeeks();renderControls();drawWaveform();}
}
async function selectLessonPractice(mode,partIndex=mode==='part'?lessonPractice.partIndex:0){
 if(!['normal','review','part','free'].includes(mode)||!practiceIsAvailable())return false;
 const song=lessonTrack(),duration=sourceDuration(song);
 const index=mode==='part'?Number(partIndex):0;
 const range=effectiveLessonPracticeRange(song,library.selectedWeek,duration,mode,index);
 if(!range.valid){toast(range.warning,true);return false;}
 if(lessonPracticeMode()===mode && (mode!=='part'||lessonPractice.partIndex===index))return true;
 const job=beginPracticeSelection();
 try{
   if(!await engine.pause()||!practiceSelectionIsCurrent(job))return false;
   lessonPractice={trackId:song.id,mode,partIndex:index};
   deferredMarker=false;
   applyLoop();
   const positioned=await engine.preparePosition(range.start);
   return positioned && practiceSelectionIsCurrent(job);
 }finally{finishPracticeSelection(job);}
}
function requireCurrentPracticeWeek(original){
 const current=readLessonPractice();
 if(!original || original.trackId!==current.trackId || original.recordingId!==current.recordingId ||
    original.weekIndex!==current.weekIndex || !current.weekRange.valid ||
    original.weekRange?.start!==current.weekRange.start || original.weekRange?.end!==current.weekRange.end)
   throw new Error('수업 구간이 바뀌었어요. 마커 설정을 다시 열어 주세요.');
 return current;
}
function reconcilePracticePart(){
 if(lessonPracticeMode()!=='part')return;
 const parts=lessonPracticeParts(lessonTrack(),library.selectedWeek,sourceDuration());
 if(parts.length)lessonPractice.partIndex=Math.min(lessonPractice.partIndex,parts.length-1);
 else lessonPractice.mode='normal';
}
async function savePracticeWeekChange(change,original,message,{resume=false}={}){
 if(!practiceIsAvailable())return false;
 requireCurrentPracticeWeek(original);
 const job=beginPracticeSelection();
 job.resumeAfter=resume&&engine.isPlaying&&engine.state==='playing';
 let completed=false;
 try{
   if(!await engine.pause()||!practiceSelectionIsCurrent(job))return false;
   const pausedPosition=engine.currentTime;
   await storeMaterials([{teacherId:teacher().id,trackId:job.trackId,practiceIndex:job.weekIndex,
     expectedRecordingId:job.recordingId,...change}],new Map(),{keepSavedRanges:true});
   if(!practiceSelectionIsCurrent(job))return false;
   reconcilePracticePart();
   deferredMarker=false;applyLoop();
   const range=plannedRange();
   const resumePosition=job.resumeAfter && range.valid && pausedPosition>=range.start && pausedPosition<range.end ? pausedPosition:week().start;
   let positioned=await engine.preparePosition(resumePosition);
   if(positioned&&practiceSelectionIsCurrent(job)&&job.manualStop&&Math.abs(engine.currentTime-week().start)>.001)
     positioned=await engine.preparePosition(week().start);
   if(!practiceSelectionIsCurrent(job))return false;
   render();if(message)toast(message);
   completed=positioned;
   return positioned;
 }finally{
   const shouldResume=completed&&job.resumeAfter&&practiceSelectionIsCurrent(job);
   finishPracticeSelection(job);
   if(shouldResume)void engine.play().catch(fail);
 }
}
async function saveLessonPracticeCuts(cuts,original){
 const current=requireCurrentPracticeWeek(original),range=current.weekRange;
 const points=Array.isArray(cuts)?cuts.map(Number):null;
 const boundaries=[range.start,...(points||[]),range.end];
 if(!points || points.some(value=>!Number.isFinite(value)) ||
    boundaries.some((value,index)=>index>0 && value-boundaries[index-1]<.1-1e-9))
   throw new Error('마커를 주차 안에서 0.1초 이상 간격으로 순서대로 입력해 주세요.');
 return savePracticeWeekChange({practiceCuts:points},original,'이 주차의 마커를 저장했습니다.');
}
async function saveLessonPracticeEnd(end,original){
 const current=requireCurrentPracticeWeek(original),range=current.weekRange;
 const value=end===null?null:Number(end);
 if(value!==null && (!Number.isFinite(value)||value-range.start<.1-1e-9||value>range.end+1e-9))
   throw new Error('주차 시작보다 0.1초 이상 뒤에서 주차 끝까지 종료점을 옮겨 주세요.');
 return savePracticeWeekChange({practiceEnd:value},original,'이 주차의 반복 종료점을 저장했습니다.',{resume:true});
}
async function changeLessonPracticeMarker(action,time,original,newTime){
 requireCurrentPracticeWeek(original);
 if(!['add','move','enable','disable','delete'].includes(action))return false;
 const marker={action:action==='enable'||action==='disable'?'toggle':action,time:Number(time)};
 if(action==='enable'||action==='disable')marker.enabled=action==='enable';
 if(action==='move')marker.to=Number(newTime);
 return savePracticeWeekChange({practiceMarker:marker},original,'이 주차의 마커를 저장했습니다.');
}
async function recordLessonPracticeMarker(){
 if(!practiceIsAvailable())return false;
 const original=readLessonPractice(),range=effectiveLessonPracticeRange(lessonTrack(),library.selectedWeek,sourceDuration(),'normal');
 // Read source time once, before any fade or asynchronous persistence can advance it.
 const position=Math.floor(engine.currentTime*1000)/1000;
 if(!range.valid || position-range.start<.1-1e-9 || range.end-position<.1-1e-9)return false;
 const nearby=original.markers.filter(marker=>marker.time-range.start>=.1-1e-9 && range.end-marker.time>=.1-1e-9 && Math.abs(marker.time-position)<.1-1e-9)
   .sort((a,b)=>Math.abs(a.time-position)-Math.abs(b.time-position))[0];
 const boundary=nearby?.time??position;
 const previous=original.markers.filter(marker=>marker.enabled && marker.time<boundary-1e-9 && marker.time>range.start)
   .reduce((start,marker)=>Math.max(start,marker.time),range.start);
 const job=beginPracticeSelection('capture');
 let completed=false,shouldPlay=false;
 try{
   warmupQueue.cancel();lessonResumeAt=null;
   // Start fading immediately. The storage transaction is never on this audible path.
   const stopped=engine.stop(previous);
   if(!await stopped||!practiceSelectionIsCurrent(job))return false;
   if(!nearby?.enabled){
     await storeMaterials([{teacherId:teacher().id,trackId:job.trackId,practiceIndex:job.weekIndex,
       expectedRecordingId:job.recordingId,practiceMarker:{action:'add',time:boundary}}],new Map(),{keepSavedRanges:true});
     if(!practiceSelectionIsCurrent(job))return false;
   }
   const parts=lessonPracticeParts(lessonTrack(),job.weekIndex,sourceDuration());
   const partIndex=parts.findIndex(part=>Math.abs(part.end-boundary)<=.001);
   if(partIndex<0)return false;
   lessonPractice={trackId:job.trackId,mode:'part',partIndex};
   deferredMarker=false;applyLoop();
   if(!await engine.preparePosition(parts[partIndex].start)||!practiceSelectionIsCurrent(job))return false;
   completed=true;shouldPlay=job.queuedPlay===true;
   toast(stopClock(boundary)+' 마커 · '+stopClock(parts[partIndex].start)+'부터 반복 준비');
   return true;
 }finally{
   const current=practiceSelectionIsCurrent(job);
   finishPracticeSelection(job);
   if(completed&&shouldPlay&&current)void engine.play().catch(fail);
 }
}
const lessonPracticeOptions={read:readLessonPractice,onMode:mode=>selectLessonPractice(mode),
 onPart:index=>selectLessonPractice('part',index),onEditCuts:saveLessonPracticeCuts,
 onWeekEnd:saveLessonPracticeEnd,onRecordMarker:recordLessonPracticeMarker,onMarkerAction:changeLessonPracticeMarker,
 onError:error=>typeof error==='string'?toast(error,true):fail(error)};
const practiceUI=createLessonPractice({host:$('lesson-practice'),...lessonPracticeOptions});
function toast(message,error=false){ clearTimeout(toastTimer); $('toast').textContent=message; $('toast').className=`toast show${error?' error':''}`; toastTimer=setTimeout(()=>$('toast').classList.remove('show'),error?6500:3800); }
function fail(error){console.error(error);toast(error?.message || '처리하지 못했습니다. 다시 시도해 주세요.',true);}
function showSaveWarning(message){
 const warning=$('save-state');warning.textContent=message;warning.hidden=false;
}
async function persist(editedTrackId){
  if(restoring)return false;
  const revision=++saveRevision;
  const snapshot=structuredClone(library);
  saveChain=saveChain.catch(()=>{}).then(()=>saveLibrary(snapshot,editedTrackId));
  try{await saveChain;if(revision===saveRevision){$('save-state').hidden=true;persistenceOK=true;}return true;}
  catch(error){persistenceOK=false;showSaveWarning('저장하지 못했습니다. 설정 · 백업에서 현재 수업을 백업해 주세요.');fail(error);}
}
// A tab can close between a button click and its IndexedDB commit.
const warmupRepeatFields=['warmupRepeat','warmupAutoNext','warmupListRepeat'];
function clearSavedRepeat(key,record){
 try{if(localStorage.getItem(key)===record)localStorage.removeItem(key);}catch{}
}
function persistRepeatChoice(){
 const warm=isWarmup(), key=pendingRepeatKey+(warm?'warmup':'week-only/'+teacher().id);
 const values=warm?Object.fromEntries(warmupRepeatFields.map(field=>[field,library.settings[field]])):{weekOnly:weekOnlyEnabled()};
 const record=JSON.stringify({revision:uid(),values});
 try{localStorage.setItem(key,record);}catch{}
 persist().then(saved=>{if(saved)clearSavedRepeat(key,record);});
}
async function restorePendingRepeat(){
 const pending=[];
 function recover(scope,target,fields){
  const key=pendingRepeatKey+scope;
  try{
   const record=localStorage.getItem(key);
   if(!record)return;
   const {values}=JSON.parse(record);
   if(fields.every(field=>typeof values?.[field]==='boolean')){
    for(const field of fields)target[field]=values[field];
    pending.push([key,record]);
   }
  }catch{}
 }
 recover('warmup',library.settings,warmupRepeatFields);
 for(const owner of library.teachers)recover('week-only/'+owner.id,owner,['weekOnly']);
 if(pending.length&&await persist())for(const [key,record] of pending)clearSavedRepeat(key,record);
}
let sidebarClasses='';
function renderSidebar(){
 sidebarLayout.setSession(homeOpen?null:isWarmup()?'warmup':'lesson',(isWarmup()?returnTeacher():teacher())?.name||'');
 const warmActive=!homeOpen&&isWarmup(),activeTeacher=!homeOpen&&!warmActive?teacher()?.id:null;
 $('warmup-nav').classList.toggle('active',warmActive);
 $('warmup-nav').setAttribute('aria-pressed',String(warmActive));
 $('teacher-count').textContent=String(library.teachers.length).padStart(2,'0');
 const roster=JSON.stringify(library.teachers.map(t=>[t.id,t.name,t.schedule,isExampleClass(t)]));
 const list=$('teacher-list');
 if(roster!==sidebarClasses){
   sidebarClasses=roster;
   const focused=list.contains(document.activeElement)?document.activeElement:null;
   const focus=focused?.dataset.teacher?`[data-teacher="${CSS.escape(focused.dataset.teacher)}"]`:
     focused?.dataset.editTeacher?`[data-edit-teacher="${CSS.escape(focused.dataset.editTeacher)}"]`:null;
   // The pencil sits beside the class button (a button cannot hold another) and accepts the same audio drops.
   const teacherButton=t=>`<div class="teacher-entry"><button class="teacher-button" data-teacher="${esc(t.id)}" title="${esc(t.name+' 선생님 · '+(t.schedule||'수업 시간 미설정'))}"><span class="teacher-avatar">${esc(t.name.slice(0,1))}</span><span class="teacher-info"><strong>${esc(t.name)} 선생님${isExampleClass(t)?'<b class="sample-class-label">예시</b>':''}</strong><small>${esc(t.schedule||'수업 시간 미설정')}</small></span>${icon('chevron')}</button><button type="button" class="teacher-edit" data-edit-teacher="${esc(t.id)}" data-drop-teacher="${esc(t.id)}" aria-haspopup="dialog" aria-controls="class-manager" aria-label="${esc(t.name)} 선생님 수업 관리" title="수업 관리 · 음원, 곡 정보, 주차 시간 수정">${icon('pencil')}</button></div>`;
   list.innerHTML=groupClassesByDay(library.teachers).map(group=>
     `<section class="class-day" aria-label="${group.label} 수업"><h3 class="class-day-label">${group.label}</h3><div class="class-day-entries">${group.teachers.map(teacherButton).join('')}</div></section>`
   ).join('');
   if(focus)list.querySelector(focus)?.focus({preventScroll:true});
 }
 for(const button of list.querySelectorAll('[data-teacher]')){
   const selected=button.dataset.teacher===activeTeacher;
   button.classList.toggle('active',selected);
   button.parentElement.classList.toggle('active',selected);
   button.setAttribute('aria-pressed',String(selected));
 }
}
let warmupRailMarkup='';
function revealWarmupRow(){
 const list=$('compact-warmup-list'), row=list.querySelector('[aria-pressed="true"]');
 if(!list.clientHeight||!row)return;
 const top=row.offsetTop, bottom=top+row.offsetHeight;
 if(top<list.scrollTop)list.scrollTop=top;
 else if(bottom>list.scrollTop+list.clientHeight)list.scrollTop=bottom-list.clientHeight;
}
function renderWarmupRail(next){
 $('compact-warmup-rail').hidden=!isWarmup();
 if(!isWarmup())return;
 const list=$('compact-warmup-list'), selected=track()?.id;
 const markup=library.warmupTracks.map(song=>{
  const subtitle=song.hasAudio?song.artist:'음원 연결 필요';
  const upcoming=song.id===next?.id;
  const label=[song.title,subtitle,upcoming?'다음 곡':''].filter(Boolean).join(' · ');
  return `<button type="button" data-rail-track="${esc(song.id)}" aria-pressed="${song.id===selected}" aria-label="${esc(label)}" title="${esc(label)}"><strong>${esc(song.title)}</strong>${upcoming?'<span class="rail-next">다음</span>':''}${subtitle?`<small>${esc(subtitle)}</small>`:''}</button>`;
 }).join('');
 if(markup===warmupRailMarkup)return;
 const focusId=list.contains(document.activeElement)?document.activeElement.dataset.railTrack:null;
 const selectedChanged=list.dataset.selected!==(selected||'');
 list.innerHTML=markup;
 warmupRailMarkup=markup;
 list.dataset.selected=selected||'';
 if(focusId)list.querySelector(`[data-rail-track="${CSS.escape(focusId)}"]`)?.focus({preventScroll:true});
 if(selectedChanged)revealWarmupRow();
}
function renderWarmups(){
 $('warmup-nav').classList.toggle('active',isWarmup());$('warmup-nav').setAttribute('aria-pressed',String(isWarmup()));
 $('warmup-count').textContent=`${library.warmupTracks.length}곡`;
 const next=upcomingWarmup();
 renderWarmupRail(next);
 $('warmup-list').innerHTML=library.warmupTracks.length?library.warmupTracks.map((s,i)=>{
  const duration=s.duration?effectivePlaybackRange(s,'warmup',0,s.duration):null;
  const trim=s.trim&&(s.trim.start>0||s.trim.end!==null);
  return `<div class="warmup-track-row ${isWarmup()&&s.id===track()?.id?'active':next?.id===s.id?'is-next':''}"><span class="warmup-row-index">${String(i+1).padStart(2,'0')}</span><button class="warmup-track-select" data-warmup="${esc(s.id)}"><span class="track-info"><strong>${esc(s.title)}${s.artist?` <span>· ${esc(s.artist)}</span>`:''}</strong><span class="warmup-track-meta"><span class="warmup-duration">${duration?.valid?timeText(duration.end-duration.start):'—'}</span>${trim?'<span class="warmup-trim-label">앞뒤 다듬음</span>':''}<span>${s.hasAudio?isWarmup()&&s.id===track()?.id?'선택됨':next?.id===s.id?'다음 곡':'재생 준비':'연결 필요'}</span></span></span></button><div class="warmup-row-actions"><button class="warmup-reorder-button" data-move-warmup="${esc(s.id)}" data-direction="-1" ${i===0?'disabled':''} aria-label="${esc(s.title)} 순서 위로">위로</button><button class="warmup-reorder-button" data-move-warmup="${esc(s.id)}" data-direction="1" ${i===library.warmupTracks.length-1?'disabled':''} aria-label="${esc(s.title)} 순서 아래로">아래로</button><button class="warmup-edit-button" data-trim-warmup="${esc(s.id)}" aria-label="${esc(s.title)} 앞뒤 자르기">다듬기</button>${songMenuButton(s,true)}</div></div>`;
 }).join(''):`<button class="warmup-empty" id="warmup-empty-add">${icon('plus')}<span>준비운동곡을 추가하세요<small>여러 곡을 한 번에 넣고 순서대로 재생할 수 있어요</small></span></button>`;
 if($('warmup-empty-add'))$('warmup-empty-add').onclick=()=>chooseAudio('warmup');
}

function renderView(){
 if(homeOpen)desktopTools.close();
 document.querySelector('.app-shell').classList.toggle('is-home',homeOpen);
 viewMotion.show(homeOpen);
 $('lesson-week-record').hidden=homeOpen||isWarmup();
 if(homeOpen)placeControl('speaker-status',$('home-actions'));
 if(homeOpen)$('go-home').setAttribute('aria-current','page');else $('go-home').removeAttribute('aria-current');
}
function showHome(){
 closeSoundMixer();closeWeekTimeEditor();
 if(homeOpen){homePlayRequest=null;++navigationId;syncAuxPlayback();return;}
 homePlayRequest=null;
 miniPlayer.close();
 modeMotion.cancel();previewingSelection=false;clearShortcut();++navigationId;homeOpen=true;waveTrim.cancel();closeMarkerMenu();warmupQueue.cancel();warmupQueue.invalidate();
 if(sourceSwitching){++switching;weekAction++;sourceSwitching=false;homeNeedsLoad=true;}
 homeStop=(engine.isPlaying || ['starting','stopping','pausing'].includes(engine.state)||engine.rateChanging)?
   stopPlayback().catch(fail):Promise.resolve();
 render();$('home-heading').focus({preventScroll:true});
}
function render(){
  renderView();
  if(homeOpen){renderedSelection=null;renderSidebar();classHome.render(library.teachers,audioRevisions,isExampleClass);return;}
  const t=teacher(), song=track();
  renderedSelection={mode:library.playbackMode,trackId:song?.id};
  $('cover-review-attribution').hidden=!(song?.sourceCredit||song?.sourceUrl);
  $('cover-review-credit').textContent=song?.sourceCredit||'';
  const sourceLink=$('cover-review-source');
  sourceLink.hidden=!song?.sourceUrl;
  if(song?.sourceUrl)sourceLink.href=song.sourceUrl;
  else sourceLink.removeAttribute('href');
  albumCover.update(song,coverSource?.id===song?.id ? coverSource?.blob : null,isWarmup()?'':t?.name);
  renderSidebar();
  $('breadcrumb-teacher').textContent=isWarmup()?'준비운동곡':`${t.name} 선생님`;
  $('class-heading').textContent=isWarmup()?'준비운동':`${t.name} 선생님 수업`;
  $('class-schedule').textContent=isWarmup()?'모든 수업에서 함께 사용하는 준비운동곡':t.schedule||'수업 시간을 등록해 주세요';
  // Classes are edited from the pencil beside the teacher's name; warmup songs keep this button.
  $('edit-teacher').innerHTML=`${icon('settings')} 곡 관리`;
  $('edit-teacher').hidden=!isWarmup();
  $('edit-teacher').disabled=false;
  $('back-to-class').classList.toggle('hidden',!isWarmup());
  const target=returnTeacher();
  const label=target?target.name+' 수업으로':'수업 선택';
  $('back-to-class').textContent=label;
  $('back-to-class').title=target?target.name+' 선생님 수업으로 돌아가기':'수업할 선생님 선택';
  $('weeks-section').classList.toggle('hidden',isWarmup());
  $('track-title').textContent=song?.title||(isWarmup()?'준비운동곡을 추가하세요':'새로운 수업을 준비하세요');
  $('compact-class-owner').textContent=isWarmup()?'':t.name+' 선생님 · ';
  $('track-artist-name').textContent=song ? (song.artist || '아티스트 미등록') : (isWarmup()?'원하는 순서로 이어서 재생하세요':'음원을 추가하고 주차별 구간을 설정해 보세요');
  $('track-label').textContent=isWarmup()?'WARMUP TRACK':'CLASS TRACK';
  const info=song?.audioInfo;
  $('quality-badge').textContent=info?.format||'원본 음원';
  $('file-meta').textContent=activeBlob&&activeTrackId===song?.id ? [info?.sampleRate?`${info.sampleRate/1000} kHz`:null,info?.bitDepth?`${info.bitDepth} bit`:null,`${(activeBlob.size/1048576).toFixed(1)} MB`,'원본 재생'].filter(Boolean).join(' · '):previewingSelection&&song?.hasAudio?'음원 준비 중':'음원을 연결해 주세요';
  $('connect-label').textContent=song?.hasAudio?'음원 변경':'음원 연결';
  $('connect-audio').setAttribute('aria-label',song?.hasAudio?'음원 변경':'음원 연결');
  $('song-count').textContent=`${t.tracks.length} TRACK${t.tracks.length===1?'':'S'}`;
  $('track-list').innerHTML=t.tracks.length?t.tracks.map(s=>`<div class="track-row-item"><button class="track-row ${!isWarmup()&&s.id===song?.id?'active':''}" data-track="${esc(s.id)}"><span class="track-icon">${icon('music')}</span><span class="track-info"><strong>${esc(s.title)} <span style="color:#8b9c82;font-weight:400">· ${esc(s.artist||'아티스트 미등록')}</span></strong><small>${esc(s.fileName||s.expectedFile||'음원을 연결해 주세요')}</small></span><span class="track-status">${s.hasAudio?icon('check'):icon('upload')}${s.hasAudio?'연결됨':'연결 필요'}</span>${icon('chevron')}</button>${songMenuButton(s,false)}</div>`).join(''):'<div class="track-empty">곡 추가를 눌러 첫 음원을 등록해 주세요.</div>';
  $('connect-audio').classList.toggle('hidden',Boolean(song?.hasAudio));
  renderWarmups();
  renderWeeks(); renderControls(); drawWaveform();
}
const pendingAttendance=new Map();
function displayedWeekRecords(owner){
 return readWeekRecords(owner).map((record,index)=>{
  const pending=pendingAttendance.get(owner.id+'/'+index);
  return pending ? mergeWeekRecordFields(record,{attendance:pending.attendance}) : record;
 });
}
function renderLessonRecord(index,record){
 const date=record?.date;
 const attendance=record?.attendance;
 const meta=[];
 if(date){
  const [year,month,day]=date.split('-');
  meta.push(`${year}년 ${Number(month)}월 ${Number(day)}일`);
 }
 if(attendance!=null)meta.push(`참석 ${attendance}명`);
 const metaLine=$('lesson-record-meta'),memo=$('lesson-record-memo');
 metaLine.textContent=meta.join(' · ');
 metaLine.hidden=!meta.length;
 memo.textContent=record?.memo||'';
 memo.hidden=!memo.textContent;
 $('lesson-record-week').value=String(index);
 const field=$('empty-record-count');
 if(document.activeElement!==field || field.dataset.teacherId!==teacher().id || field.dataset.recordIndex!==String(index)){
  field.dataset.teacherId=teacher().id;
  field.dataset.recordIndex=String(index);
  field.dataset.savedAttendance=String(attendance??'');
  field.value=field.dataset.savedAttendance;
 }
 $('lesson-record-edit').textContent=record?'기록 수정':'기록하기';
}
function canEditWeekTime(){return !homeOpen&&!isWarmup()&&!sourceSwitching&&!practiceSelection&&Boolean(lessonTrack());}
function renderWeeks(){
 const song=lessonTrack(), selected=library.selectedWeek, w=week();
 renderWeekStop(song, selected);
 if(isWarmup()){
  const p=plannedRange();
  $('active-week-tag').innerHTML=`WARM UP <span>${p.trimmed?'다듬은 구간':'준비운동곡'}</span>`;
  $('range-summary').textContent=p.valid?`${timeText(p.start)} – ${timeText(p.end)} · ${repeatEnabled()?'한 곡 반복':library.settings.warmupAutoNext?'다음 곡으로 이어 재생':'한 곡 재생'}`:'음원을 연결해 주세요';
  return;
 }
 const owner=teacher(),records=displayedWeekRecords(owner),duration=sourceDuration(song);
 // A save from the mini player can refresh this row while a main-player draft is open.
 const editor=$('week-time-form');
 if(editor && editor.getAttribute('aria-busy')!=='true'){
   const item=song?.weeks?.[editor.dataset.weekIndex];
   if(!item || editor.dataset.originalStart!==String(item.start) || editor.dataset.originalEnd!==String(item.end))
     closeWeekTimeEditor(editor.contains(document.activeElement));
 }
 renderLessonRecord(selected,records[selected]);
 renderWeekGrid($('week-grid'),owner.id,records.map((record,index)=>{
  const range=duration && effectivePlaybackRange(song,'lesson',index,duration);
  return {index,selected:index===selected,item:song?.weeks?.[index]||{start:0,end:null},record,
   selectable:Boolean(song&&!sourceSwitching&&range?.valid!==false),editableTime:canEditWeekTime(),
   warning:range?.valid===false?range.warning:'',timeText,icon,esc};
 }));
 const practiceMode=lessonPracticeMode();
 const practiceLabel=practiceMode==='review'?`1~${selected+1}주차 누적 복습 반복`:practiceMode==='part'?`${lessonPractice.partIndex+1}파트 반복`:practiceMode==='normal'?'주차 반복':'자유 재생';
 $('active-week-tag').innerHTML=`WEEK 0${selected+1} <span>${practiceLabel||`${selected+1}주차 구간`}</span>`;
 $('range-summary').textContent=`${practiceLabel} ${timeText(w.start)} – ${w.end===null?'곡 끝':timeText(w.end)}`;
 practiceUI.sync();
}
function renderPlaybackRate(){
 const rate=engine.playbackRate;
 $('current-rate').textContent=rate+'배속';
 for(const button of document.querySelectorAll('[data-rate]')){
   const active=Number(button.dataset.rate)===rate;
   button.classList.toggle('active',active);
   button.setAttribute('aria-pressed',String(active));
 }
}
function syncWaveVolumeAvailability(){
 const ready=!!activeBlob&&activeTrackId===track()?.id&&engine.duration>0;
 waveVolume.disabled=$('open-track-volume').disabled=!ready||sourceSwitching||restoring||waveTrim.active;
}
function renderControls(){
 syncAuxPlayback();
 if(homeOpen)return;
 renderEmptyPlayer();
 const ready=!!activeBlob&&activeTrackId===track()?.id&&engine.duration>0;
 const editableTime=canEditWeekTime();
 for(const pencil of $('week-grid').querySelectorAll('[data-edit-week]'))pencil.disabled=!editableTime;
 waveTrim.sync(ready&&!sourceSwitching?track():null,ready?engine.duration:0);
 const busy=['loading','positioning'].includes(engine.state)||sourceSwitching||!!practiceSelection,stopping=!previewingSelection&&engine.state==='stopping';
 const openingSong=homePlayRequest?.navigation===navigationId;
 const captureQueued=practiceSelection?.kind==='capture'&&practiceSelection.queuedPlay===true;
 const continuing=lessonResumeAt===switching || Boolean(warmupQueue?.busy) || openingSong || captureQueued || practiceSelection?.resumeAfter===true;
 const playing=!previewingSelection&&(engine.state==='playing'||engine.state==='starting'||engine.rateChanging||continuing);
 document.querySelectorAll('[data-week]').forEach(b=>{const song=lessonTrack(),duration=sourceDuration(song),valid=!duration||effectivePlaybackRange(song,'lesson',Number(b.dataset.week),duration).valid;b.disabled=busy||!song||isWarmup()||!valid;});
 $('play').disabled=!continuing && (!ready||busy||!plannedRange().valid);
 const positioningBlocked=!ready||busy||stopping||engine.state==='pausing'||engine.rateChanging||continuing||!plannedRange().valid;
 $('restart').disabled=$('seek-start').disabled=$('seek-end').disabled=positioningBlocked;
 $('pause-playback').disabled=positioningBlocked || !playing;
 const pendingPlay=openingSong || captureQueued || (previewingSelection?continuing:engine.queuedPlay);
 $('play').querySelector('use').setAttribute('href',playing||pendingPlay?'#i-stop':'#i-play');
 $('play').querySelector('span').textContent=pendingPlay?'재생 취소':playing?'정지':stopping?'시작점부터 재생':'재생';
 $('play').title=pendingPlay?'대기 중인 재생 취소 (Space)':playing&&lessonPracticeMode()==='normal'&&!isWarmup()?'클릭: 페이드 정지 · Space: 현재 위치에 마커를 찍고 해당 파트 반복 준비':playing?'볼륨을 서서히 줄이고 시작점으로 돌아가기 (Space)':stopping?'페이드 정지 완료 후 시작점부터 재생':`${timeText(displayPosition())}에서 볼륨을 서서히 올리며 재생 (Space)`;
 $('play').setAttribute('aria-label',pendingPlay?'대기 중인 재생 취소':playing?'페이드 정지':stopping?'정지 후 시작점부터 재생':'페이드 재생');
 $('play').setAttribute('aria-description',!isWarmup()&&lessonPracticeMode()==='normal'&&playing?
   '클릭하면 마커 없이 정지합니다. Space 키는 현재 위치를 파트 마커로 저장한 뒤 정지합니다.':'Space 키로도 재생하거나 정지할 수 있습니다.');
 $('player-card').classList.toggle('is-playing',!previewingSelection&&engine.isPlaying);
 const stopAt=currentLessonStop();
 const fadingAtMarker=stopAt!==null&&!deferredMarker&&engine.segmentEnding;
 const practice=lessonPracticeActive(),practiceMode=lessonPracticeMode();
 $('edit-week-stop').disabled=!lessonTrack()?.weeks?.[library.selectedWeek]||busy||stopping||engine.state==='pausing'||engine.rateChanging;
 $('add-stop-marker').disabled=!ready||busy||stopping||engine.state==='pausing'||engine.rateChanging||isWarmup()||fadingAtMarker||practice&&engine.segmentEnding;
 const modeButton=$('loop'),warm=isWarmup(),modeLabel='한 곡 반복',modeIcon=warm||practice?'loop':'cue-end';
 modeButton.hidden=!warm;
 modeButton.disabled=busy||stopping||engine.state==='pausing'||engine.rateChanging||(warm?!track():!lessonTrack());
 modeButton.classList.toggle('active',warm&&repeatEnabled());
 modeButton.setAttribute('aria-pressed',String(warm&&repeatEnabled()));
 modeButton.setAttribute('aria-label',modeLabel);
 modeButton.querySelector('span').textContent=modeLabel;
 modeButton.querySelector('use').setAttribute('href','#i-'+modeIcon);
 modeButton.title='한 곡 반복 (L)';
 const rangeStatus=warm?(repeatEnabled()?'한 곡 반복':library.settings.warmupAutoNext?'연속 재생':'한 곡 재생')
   :practice?(practiceMode==='normal'?'선택한 주차':practiceMode==='review'?'누적 복습':`${lessonPractice.partIndex+1}파트`)+' 계속 반복'
   :stopAt!==null?(deferredMarker?'다음 재생 · ':'')+stopClock(stopAt)+(library.settings.fade>0?' 정지 마커부터 페이드아웃':' 정지 마커에서 정지'):'자유 재생 · 곡 끝까지';
 $('loop-note').innerHTML=icon(modeIcon)+' '+rangeStatus;
 $('fade-shortcut').textContent=`${library.settings.fade.toFixed(1)}초`;
 document.querySelectorAll('[data-rate]').forEach(button=>{button.disabled=stopping||busy;});
 $('volume').value=library.settings.volume*100;$('volume-label').textContent=`${Math.round(library.settings.volume*100)}%`;
 syncMainSlider($('volume'),library.settings.volume*100);
 syncWaveVolumeAvailability();
 renderTrackVolume();
 const modeBadge=$('output-mode-badge');if(modeBadge)modeBadge.classList.toggle('hidden',engine.outputMode!=='native');
 const boostBadge=$('output-gain-badge');if(boostBadge){boostBadge.textContent=`음량 +${library.settings.outputGainDb} dB`;boostBadge.classList.toggle('hidden',!library.settings.outputGainDb);}
 const stateNames={positioning:'시작점 준비 중','segment-ended':'재생 범위 완료',loading:'음원 불러오는 중',starting:'재생 준비 중',playing:'재생 중',pausing:'볼륨을 줄이는 중',paused:'일시정지',stopping:engine.queuedPlay?'페이드 정지 후 처음부터 재생 대기':'볼륨을 줄인 뒤 시작점으로 이동 중',stopped:'정지 · 시작점에서 대기',ready:'재생 준비 완료',ended:'곡 재생 완료',error:'음원을 확인해 주세요',empty:'음원 연결 대기'};
 $('playback-state').textContent=stateNames[engine.state]||'재생 준비';
 if(fadingAtMarker && engine.segmentEnding && engine.state==='playing'){
   const nextRate=library.settings.rate!==engine.playbackRate ? ' · 다음 재생 '+library.settings.rate+'배속' : '';
   $('playback-state').textContent='정지 마커 · 페이드아웃 중'+nextRate;
 }
 if(!ready&&!busy)$('playback-state').textContent='음원 연결 대기';
 if(ready&&!plannedRange().valid)$('playback-state').textContent=plannedRange().warning;
 if(engine.rateChanging)$('playback-state').textContent='배속 전환 중 · 현재 위치에서 이어 재생';
 if(practiceSelection?.kind==='capture')$('playback-state').textContent=engine.state==='stopping'?'마커 위치 기록 · 페이드 정지 중':'마커 저장 후 파트 반복 준비 중';
 if(warmupQueue?.busy)$('playback-state').textContent='다음 준비운동곡 준비 중';
 if(previewingSelection)$('playback-state').textContent=track()?.hasAudio?'음원 준비 중':'음원 연결 대기';
 const duration=previewingSelection?sourceDuration():ready?engine.duration:0;
 $('seek').disabled=!ready||stopping||busy||engine.rateChanging||!!warmupQueue?.busy; $('seek').max=duration||100;
 $('duration').textContent=duration?formatTime(duration):'--:--';
 $('restart').title=isWarmup()?'곡 처음부터 재생 (R)':practice?'선택한 연습 구간 시작부터 재생 (R)':'선택한 주차 시작부터 재생 (R)';
 $('restart').setAttribute('aria-label',isWarmup()?'곡 처음부터 재생':practice?'연습 구간 시작부터 재생':'주차 시작부터 재생');
 practiceUI.sync();
 renderQueueControls();
 updateTime();
 miniPlayer.sync();
}
const miniPlayer=createMiniPlayer({
 button:$('open-mini-player'),template:$('mini-player-template'),
 onPlaybackSpace:()=>handlePlaybackSpace().catch(fail),
 practice:lessonPracticeOptions,
 read:()=>{
   const warmup=isWarmup(),range=week(),owner=teacher(),song=track();
   const navigationBlocked=homeOpen || restoring || isImporting || sourceSwitching || !!practiceSelection;
   return {song:song?.title || '음원 연결 대기',artist:song?.artist||'',warmup,
     teacherId:owner.id,returnTeacherId:returnTeacher()?.id,upcomingWarmupId:upcomingWarmup()?.id,trackId:song?.id,teachers:library.teachers,
     warmups:library.warmupTracks,attendance:displayedWeekRecords(owner).map(record=>record?.attendance??null),
     selectedWeek:library.selectedWeek,ranges:lessonTrack()?.weeks||[],navigationBlocked,
     context:warmup?'준비운동':owner.name+' 선생님 · '+(library.selectedWeek+1)+'주차'+
       (lessonPracticeMode()==='review'?' · 누적 복습':lessonPracticeMode()==='part'?` · ${lessonPractice.partIndex+1}파트`:''),
     range:timeText(range.start)+' – '+(range.end===null?'곡 끝':timeText(range.end)),
     blocked:navigationBlocked || !$('empty-upload-panel').hidden};
 },
 selectTeacher,
 selectWarmup:id=>selectWarmup(id??library.selectedWarmupTrack),
 setAttendance:(ownerId,index,value)=>{
   if(isWarmup()||homeOpen||teacher()?.id!==ownerId||isImporting||restoring)
     throw new Error('수업을 다시 선택한 뒤 참석 인원을 입력해 주세요.');
   return saveWeekAttendance(ownerId,index,parseWeekRecord({date:'',attendance:value,memo:''})?.attendance??null);
 },
 saveWeekRange,
 clock:()=>formatTime(displayPosition()),renderWallClock,sampleNativeFade:()=>engine.sampleNativeFade(),
 readWave:()=>{
   const song=track(), ready=!!activeBlob && activeTrackId===song?.id;
   const duration=previewingSelection?sourceDuration(song):ready?engine.duration:0;
   const plan=plannedRange(), weekOnly=lessonPracticeActive()||weekOnlyEnabled(), item=isWarmup()?null:song?.weeks?.[library.selectedWeek];
   return {duration,position:displayPosition(),waveform:song?.waveform,peaks:song?.peaks,amplitude:getTrackVolumePercent(song)/100,
     start:plan.valid?plan.start:0,end:plan.valid?plan.end:0,weekOnly:weekOnly&&plan.valid,
     trimStart:song?.trim?.start||0,trimEnd:song?.trim?.end??duration,
     markers:item?.stopMarkers,stopAt:item?.stopAt,activeStop:item?.stopEnabled && !weekOnly?item.stopAt:null,
     enabled:ready && !homeOpen && !restoring && !isImporting && !waveTrim.active && !$('seek').disabled};
 },
 seekWave:seekInPlayer,formatWaveTime:timeText,formatWeekField,
 adjustTrackVolume:adjustSongVolumeByKey,finishTrackVolume:finishSongVolumeKeys,
 onError:message=>toast(message,true)
});
function emptyTargetKey(){
 return JSON.stringify([isWarmup()?'warmup':teacher()?.id,track()?.id||'']);
}
function placeControl(id,host){
 const button=$(id);
 if(button.parentElement!==host)host.append(button);
}
function renderEmptyPlayer(){
 const panel=$('empty-upload-panel'),button=$('player-empty-drop');
 button.disabled=sourceSwitching||emptyUploadPending||!firstSourceResolved;
 $('empty-test-track').disabled=button.disabled||testTrackPending;
 $('empty-youtube-import').disabled=button.disabled;
 if((sourceSwitching||!firstSourceResolved)&&!previewingSelection)return;
 const song=track();
 const connected=song && (song.hasAudio || (coverSource?.id===song.id && coverSource.blob));
 const empty=!connected, key=emptyTargetKey();
 if(key!==emptyStageKey||!empty){
   $('player-file-status').textContent='';
   panel.dataset.dragging='false';
   emptyStageKey=key;
 }
 if(empty)closeSoundMixer();
 panel.hidden=!empty;
 const card=$('player-card'),deck=$('player-deck');
 card.classList.toggle('is-empty-player',empty);
 if(empty)desktopTools.close();
 placeWeekStrip();
 $('lesson-record-week').hidden=!empty||isWarmup();
 $('empty-record-count-field').hidden=!empty||isWarmup();
 $('lesson-record-heading').textContent=empty?'수업 기록':`${library.selectedWeek+1}주차 수업 기록`;
 deck.inert=empty;
 if(empty)deck.setAttribute('aria-hidden','true');else deck.removeAttribute('aria-hidden');
 // An empty deck is inert. Its song controls live on the drop card until audio is connected.
 const actions=$('empty-player-actions'), toolbar=$('track-toolbar');
 const pool=isWarmup()?library.warmupTracks:teacher()?.tracks||[];
 placeControl('open-playlist',empty&&(isWarmup()||pool.length>1)?actions:toolbar);
 placeControl('edit-teacher',empty?actions:toolbar);
 placeControl('back-to-class',empty?actions:toolbar);
 if(!homeOpen)placeControl('speaker-status',empty?$('empty-speaker-slot'):$('song-actions'));
}
function renderQueueControls(){
 // Import/restore finalizers refresh this shared row after clearing their busy flags.
 practiceUI.sync();
 desktopTools.update(isWarmup(),Boolean(isWarmup()||adjacentTrack(-1)||adjacentTrack(1)));
 const navBlocked=sourceSwitching || restoring || isImporting || !!practiceSelection || !!warmupQueue?.busy || engine.rateChanging ||
   ['stopping','pausing','positioning','loading'].includes(engine.state);
 for(const [id,direction,label] of [['previous-track',-1,'이전 곡'],['next-track',1,'다음 곡']]){
   const target=adjacentTrack(direction),button=$(id);
   button.disabled=navBlocked||!target;
   button.title=target?label+' · '+target.title:label+' 없음';
 }
 const controls=$('warmup-queue-controls');if(!controls)return;
 controls.classList.toggle('hidden',!isWarmup());
 const next=upcomingWarmup();
 const caption=controls.querySelector('.queue-next-preview>span:first-child');if(caption)caption.textContent=next?'다음':'목록';
 $('warmup-next-label').textContent=next?next.title:!library.warmupTracks.length?'준비운동곡을 추가하세요':!library.settings.warmupAutoNext?'자동 넘김 꺼짐':library.settings.warmupListRepeat&&track()?.hasAudio?'현재 곡 다시 재생':'마지막 곡입니다';
 $('warmup-auto-next').setAttribute('aria-pressed',String(library.settings.warmupAutoNext));
 $('warmup-list-repeat').setAttribute('aria-pressed',String(library.settings.warmupListRepeat));
}
function displayPosition(){
 return previewingSelection ? week().start : engine.currentTime;
}
function updateTime(){
 const position=displayPosition();
 const text=formatTime(position);if($('current-time').textContent!==text)$('current-time').textContent=text;
 if(previewingSelection||engine.state==='stopped'||seekPointer===null)$('seek').value=position;
 if(!renderFrame)renderFrame=requestAnimationFrame(()=>{
   renderFrame=0;
   renderFadeMonitor();
   const duration=previewingSelection?sourceDuration():engine.duration;
   const pixel=duration?Math.round(displayPosition()/duration*$('waveform').width):0;
   if(pixel!==lastWavePixel)drawWaveform();
 });
}
function renderFadeMonitor(){
 paintFadeMonitor(engine.visualState,engine.visualTransition,engine.isPlaying);
}
function applyLoop(){
 const p=plannedRange();
 if(!p.valid){engine.setLoop(0,0,false);engine.clearPlaybackRange();return false;}
 const full=effectivePlaybackRange(track(),'warmup',0,sourceDuration());
 const options={fadeOutSeconds:library.settings.fade};
 let bounds=full;
 const marker=deferredMarker?null:currentLessonStop();
 if(lessonPracticeActive() || weekOnlyEnabled() || marker!==null){
   bounds={start:p.start,end:marker??p.end};
   options.fadeTailLimit=full.end;
 }
 engine.setLoop(p.start,p.end,repeatEnabled());
 engine.setPlaybackRange(bounds.start,bounds.end,options);
 if(p.warning)toast(p.warning);
 return true;
}
async function loadCurrent(options={}){
 const editor=$('week-time-form');
 if(editor && (editor.getAttribute('aria-busy')!=='true' || isWarmup() ||
    editor.dataset.owner!==teacher()?.id || editor.dataset.track!==track()?.id))closeWeekTimeEditor();
 if(homeOpen){homeNeedsLoad=true;return;}
 homeNeedsLoad=false;
 const request=++switching;
 if(isWarmup()||lessonPractice.trackId!==track()?.id)resetLessonPractice();
 const modeChanged=renderedSelection!==null && renderedSelection.mode!==library.playbackMode;
 const trackChanged=renderedSelection!==null && renderedSelection.trackId!==track()?.id;
 const selectionChanged=modeChanged||trackChanged;
 ++weekAction;
 sourceSwitching=true;
 previewingSelection=!renderedSelection || selectionChanged || previewingSelection;
 function renderSelection(){
   if(previewingSelection&&options.resetRate!==false)library.settings.rate=1;
   clearShortcut();waveTrim.cancel();deferredMarker=false;closeMarkerMenu();
   if(!options.fromQueue){warmupQueue?.cancel();if(!isWarmup())warmupQueue?.invalidate();}
   if(selectionChanged || coverSource?.id!==track()?.id){
     coverSource=null;
     if(selectionChanged)albumCover.beginTrackChange(track());else albumCover.clear();
   }
   if(previewingSelection)render();else renderControls();
 }
 if(modeChanged)modeMotion.change(renderSelection);
 else if(trackChanged)modeMotion.changeTrack(renderSelection);
 else renderSelection();
 try{
 await engine.pause();if(request!==switching)return;
 engine.clearPlaybackRange();
 if(options.resetRate!==false){library.settings.rate=1;engine.setRate(1);}
 const song=track();activeBlob=null;activeTrackId=null;
 if(!song){engine.dispose();engine=new AudioEngine();wireEngine();applySettings();render();return;}
 try{
  const entry=options.entry?.id===song.id?options.entry:null;
  const blob=entry?.blob||await getAudio(song.id);if(request!==switching)return;
  if (!song.fileName && blob?.name) {
    song.fileName=blob.name;
    updateFilenameTitle(song,isWarmup()?'':teacher()?.name);
    void persist();
  }
  coverSource=blob ? {id:song.id,blob} : null;
  albumCover.update(song,blob,isWarmup()?'':teacher()?.name);
  if(!blob){song.hasAudio=false;engine.dispose();engine=new AudioEngine();wireEngine();applySettings();render();return;}
  activeBlob=blob;activeTrackId=song.id;
  engine.setTrackVolume(getTrackVolumePercent(song)/100);
  await engine.load(blob,entry?{prepared:entry.prepared}:{});if(request!==switching)return;
  song.duration=engine.duration;
  if(lessonPracticeMode()==='part'){
   const parts=lessonPracticeParts(song,library.selectedWeek,engine.duration);
   if(parts.length)lessonPractice.partIndex=Math.min(lessonPractice.partIndex,parts.length-1);
   else resetLessonPractice();
  }
  const p=plannedRange();
  // An out-of-range saved week can still be corrected using the connected waveform.
  const fileRange=p.valid?p:effectivePlaybackRange(song,'warmup',0,engine.duration);
  const positioned=await engine.preparePosition(fileRange.valid?fileRange.start:0);if(request!==switching)return;
  if(!positioned){activeBlob=null;render();return;}
  song.hasAudio=true;analyzeWaveform(song,blob);applyLoop();render();
 }catch(error){if(error.name!=='AbortError')fail(error);if(request===switching){activeBlob=null;if(!coverSource)albumCover.clear();render();}}
 }finally{if(request===switching){sourceSwitching=false;previewingSelection=false;firstSourceResolved=true;renderControls();if(isWarmup())prefetchWarmup();}}
}
function prefetchWarmup(){
 if(homeOpen||!warmupQueue||!isWarmup()||!library.settings.warmupAutoNext||!track())return;
 warmupQueue.prepareNext(track().id).then(()=>{if(isWarmup()){renderWarmups();renderQueueControls();}}).catch(()=>{});
}
function stopPlayback(){
 if(practiceSelection){practiceSelection.resumeAfter=false;practiceSelection.queuedPlay=false;practiceSelection.manualStop=true;}
 const cancelAdvance=lessonResumeAt===switching || warmupQueue?.busy;
 lessonResumeAt=null;
 warmupQueue?.cancel();
 // The source loader already pauses and cues the new song. Cancel only its
 // pending play so another pause cannot interrupt preparing that position.
 if(sourceSwitching)return cancelAdvance?Promise.resolve(true):engine.pause();
 return engine.stop(week().start);
}
function adjacentTrack(direction){
 const selected=track();
 if(!selected)return null;
 if(isWarmup()){
   const target=nextWarmup(library,selected.id,direction);
   return target?.id===selected.id ? null : target;
 }
 const songs=teacher()?.tracks || [];
 for(let i=songs.indexOf(selected)+direction;i>=0 && i<songs.length;i+=direction){
   if(songs[i].hasAudio)return songs[i];
 }
 return null;
}
async function skipTrack(direction){
 const target=adjacentTrack(direction);
 if(!target||homeOpen||sourceSwitching||restoring||isImporting||warmupQueue.busy)return;
 if(isWarmup())return advanceWarmup(direction);
 const request=switching+1;
 if(engine.state==='playing'||engine.state==='starting')lessonResumeAt=request;
 library.selectedTrack=target.id;
 try {
   await loadCurrent({resetRate:false});
   if(request!==switching||homeOpen||isWarmup()||track()?.id!==target.id)return;
   const resume=lessonResumeAt===request && activeTrackId===target.id && !!activeBlob && plannedRange().valid;
   render();void persist();
   if(resume)await engine.play();
 }finally{
   if(lessonResumeAt===request)lessonResumeAt=null;
   renderControls();
 }
}
async function advanceWarmup(direction=1,automatic=false){
 if(!isWarmup()||!track()||sourceSwitching)return false;
 const autoplay=automatic||engine.isPlaying||engine.state==='starting'||engine.rateChanging;
 return warmupQueue.advance(track().id,{direction,automatic,autoplay});
}
function moveWarmup(id,direction){
 const index=library.warmupTracks.findIndex(song=>song.id===id),next=index+direction;
 if(index<0||next<0||next>=library.warmupTracks.length)return;
 warmupQueue.cancel();warmupQueue.invalidate();
 const [song]=library.warmupTracks.splice(index,1);library.warmupTracks.splice(next,0,song);
 renderWarmups();renderQueueControls();persist();prefetchWarmup();
}

function applySettings(){engine.setRate(library.settings.rate);engine.setVolume(library.settings.volume);engine.setFade(library.settings.fade);engine.setOutputGainDb(library.settings.outputGainDb);}
function syncAuxPlayback(){
 const playPending=Boolean(engine.queuedPlay || engine.rateChanging || homePlayRequest ||
  warmupQueue?.busy || lessonResumeAt===switching);
 auxStandby.setPlayback({playing:engine.isPlaying || playPending,transportState:engine.state,volume:firstSourceResolved?engine.volume:0});
}
function activateAuxIfNeeded(resume){
 if(firstSourceResolved && engine.volume>0 && auxStandby.needsActivation)return auxStandby.activate({resume});
}
function setAuxStandbyEnabled(enabled,resume=true){
 syncAuxPlayback();
 auxStandby.setEnabled(enabled);
 if(enabled)return activateAuxIfNeeded(resume);
}
function activateAuxOnGesture(event){
 if(!event.isTrusted || event.repeat)return;
 if(helpIsOpen() || event.target?.closest?.('#open-help'))return;
 if((event.type==='click' || event.key==='Enter') && event.target?.closest?.('#aux-standby-toggle'))return;
 void activateAuxIfNeeded(true);
}
window.addEventListener('click',activateAuxOnGesture,true);
window.addEventListener('keydown',activateAuxOnGesture,true);
// The speaker and the broadcast routing belong to this browser, independent of class backups.
const auxPreferenceKey='lesson-loop.aux-standby-enabled';
const auxIntervalMinutes=AUX_INTERVAL_MS/60000;
const auxSignalDescription=`음악이 멈춘 동안 ${auxIntervalMinutes}분마다 작은 Boop 소리가 한 번 납니다.`;
let auxPreference=true,auxPreferenceSaved=true;
function restoreAuxPreference(){
 if(auxPreferenceSaved){
   try{auxPreference=localStorage.getItem(auxPreferenceKey)!=='false';}catch{}
 }
 void setAuxStandbyEnabled(auxPreference,false);
 renderAuxStandbySetting();
}
window.addEventListener('pagehide',()=>auxStandby.setEnabled(false));
window.addEventListener('pageshow',event=>{if(event.persisted)restoreAuxPreference();});
window.addEventListener('storage',event=>{
 if(event.key!==auxPreferenceKey && event.key!==null)return;
 auxPreferenceSaved=true;
 restoreAuxPreference();
});
function wireEngine(){
 syncAuxPlayback();
 engine.on('volumechange',()=>{
   syncAuxPlayback();
   void activateAuxIfNeeded(Boolean(navigator.userActivation?.isActive));
 });
 $('go-home').toggleAttribute('data-playing',engine.isPlaying);
 engine.on('timeupdate',updateTime);
 renderPlaybackRate();
 engine.on('ratechange',renderPlaybackRate);
 engine.on('outputgainchange',snapshot=>{
  const changed=library.settings.outputGainDb!==snapshot.outputGainDb;
  library.settings.outputGainDb=snapshot.outputGainDb;
  const select=$('output-gain-setting');if(select)select.value=String(snapshot.outputGainDb);
  renderControls();if(changed)persist();
 });
 engine.on('statechange',snapshot=>{
  $('go-home').toggleAttribute('data-playing',snapshot.isPlaying);
  if((snapshot.state==='stopped'||snapshot.state==='paused') && deferredMarker){deferredMarker=false;applyLoop();renderWeekStop(lessonTrack(),library.selectedWeek);}
  renderControls();
  if(snapshot.state==='ended'&&activeBlob&&activeTrackId===track()?.id&&!sourceSwitching&&!warmupQueue?.busy)engine.stop(week().start);
 });
 engine.on('segmentend',()=>{
  if(homeOpen||sourceSwitching||restoring||!activeBlob||activeTrackId!==track()?.id||warmupQueue?.busy)return;
  if(isWarmup()&&library.settings.warmupAutoNext&&!repeatEnabled())advanceWarmup(1,true).catch(fail);
  else engine.stop(week().start);
 });
 engine.on('error',({error,message})=>toast(error?.name==='NotAllowedError'?'브라우저가 재생을 막았습니다. 재생 버튼을 다시 눌러 주세요.':message||'지원하지 않는 음원입니다. 다른 파일을 연결해 주세요.',true));
}
warmupQueue=new WarmupQueue({
 library:()=>library,getAudio,prepare:prepareAudioForPlayback,
 load:async entry=>{library.selectedWarmupTrack=entry.id;await loadCurrent({entry,resetRate:false,fromQueue:true});await persist();render();return activeTrackId===entry.id&&!!activeBlob&&engine.state!=='error';},
 play:()=>engine.play(),onState:()=>renderControls(),
 onMissing:song=>{song.hasAudio=false;persist();renderWarmups();},
 onComplete:async({automatic})=>{if(automatic){await engine.stop(week().start);toast('준비운동 재생목록을 모두 재생했습니다.');}else toast('이 방향에 연결된 준비운동곡이 없습니다.');},
 onError:fail,
});
wireEngine();
function waveColors(){
 const palette=document.documentElement.style;
 return {
  base:palette.getPropertyValue('--album-wave-base') || '#766c79',
  selected:palette.getPropertyValue('--album-wave-selected') || '#ca95a5',
  active:palette.getPropertyValue('--album-wave-active') || '#f7dae2',
  accent:palette.getPropertyValue('--album-accent') || '#eda3b2',
  cursor:palette.getPropertyValue('--album-text') || '#f9edf1'
 };
}
function drawWaveform(){
 const canvas=$('waveform'),width=canvas.clientWidth,height=canvas.clientHeight;
 if(!width||!height)return;
 // Keep the bitmap at its destination resolution while the deck animates its visual width.
 const dpr=window.devicePixelRatio||1,w=Math.round(width*dpr),h=Math.round(height*dpr);
 if(canvas.width!==w||canvas.height!==h){canvas.width=w;canvas.height=h;}
 const c=canvas.getContext('2d');c.clearRect(0,0,w,h);
 const song=track(),dur=previewingSelection?sourceDuration(song):activeTrackId===song?.id?engine.duration:0,range=waveTrim.range || week();
 const xstart=dur?Math.min(w,range.start/dur*w):0,xend=dur?Math.min(w,(range.end??dur)/dur*w):w*.28;
 const playhead=dur?Math.max(0,Math.min(w,displayPosition()/dur*w)):0;
 lastWavePixel=Math.round(playhead);
 const colors=waveColors();
 c.fillStyle=colors.accent;c.globalAlpha=dur ? .11 : .03;c.fillRect(xstart,0,xend-xstart,h);c.globalAlpha=1;
 $('waveform-empty').classList.toggle('hidden',Boolean((activeBlob&&activeTrackId===song?.id)||(previewingSelection&&song?.hasAudio)));
 const count=Math.max(1,Math.floor(width/2.5)),step=w/count,barWidth=Math.max(1,step-.75*dpr);
 const bars=sampleDeckWaveform(song?.waveform,song?.peaks,count);
 // The trim editor needs the original peaks, including when the song is muted.
 const amplitude=waveTrim.active?1:getTrackVolumePercent(song)/100;
 const outsideAlpha=dur && !waveTrim.active && (lessonPracticeActive()||weekOnlyEnabled()) && plannedRange().valid ? .4 : 1;
 for(let i=0;i<count;i++){
  const x=i*step;
  const inRange=dur && x>=xstart && x<=xend;
  c.fillStyle=inRange?(x<=playhead?colors.active:colors.selected):colors.base;
  c.globalAlpha=inRange?1:outsideAlpha;
  paintWaveformBar(c,x,h/2,barWidth,h*.9,bars[i],amplitude);
 }
 c.globalAlpha=1;
 if(dur){
  c.strokeStyle=colors.accent;c.lineWidth=dpr;c.setLineDash([3*dpr,3*dpr]);
  [xstart,xend].forEach(x=>{c.beginPath();c.moveTo(x,0);c.lineTo(x,h);c.stroke();});c.setLineDash([]);
  const x=playhead;c.strokeStyle=colors.cursor;c.lineWidth=1.5*dpr;c.beginPath();c.moveTo(x,3*dpr);c.lineTo(x,h);c.stroke();
  c.fillStyle=colors.cursor;c.beginPath();c.moveTo(x-4*dpr,0);c.lineTo(x+4*dpr,0);c.lineTo(x,5*dpr);c.fill();
 }
}
async function selectWeek(index){
 const song=lessonTrack();
 if(homeOpen||isWarmup()||!song||sourceSwitching||restoring||isImporting||practiceSelection)return;
 closeWeekTimeEditor();
 waveTrim.cancel();
 const range=effectivePlaybackRange(song,'lesson',index,sourceDuration(song));
 if(activeBlob&&!range.valid){toast(range.warning,true);return;}
 const {start,end}=range.valid?range:song.weeks[index];
 const choice={index,revision:++shortcutRevision,title:(index+1)+'주차',detail:timeText(start)+' – '+(end===null?'곡 끝':timeText(end))};
 showShortcut(choice.title,choice.detail,true);
 if(!activeBlob){
   selectLessonWeek(index);
   const request=switching+1;
   await loadCurrent({resetRate:false});
   if(request!==switching||homeOpen)return;
   render();revealWeekSelection($('week-grid'));void persist();return;
 }
 // Keep the original pause fade, then cue the latest requested week. If another
 // key arrives while seeking, let preparation finish before cueing that week.
 if(weekSelection?.action===weekAction && weekSelection.navigation===navigationId && weekSelection.song===song){
   weekSelection.choice=choice;return;
 }
 const job={action:++weekAction,navigation:navigationId,song,choice};
 let finish;
 job.completion=new Promise(resolve=>{finish=resolve;});
 weekSelection=job;
 const current=()=>job.action===weekAction && job.navigation===navigationId && track()===song && !homeOpen;
 // Pausing cancels a decoder speed switch. Carry that requested speed to the
 // newly cued week unless a later speed choice has superseded it.
 const interruptedRate=engine.rateChanging||engine.playbackRate!==library.settings.rate ? ++rateChoice : null;
 let applied=false;
 try{
   if(!await engine.pause()||!current())return;
   if(interruptedRate===rateChoice)engine.setRate(library.settings.rate);
   let target;
   do{
     target=job.choice;deferredMarker=false;selectLessonWeek(target.index);
     applyLoop();
     const positioned=await engine.preparePosition(week().start);
     if(!current()||!positioned)return;
   }while(job.choice!==target);
   renderWeeks();renderControls();drawWaveform();revealWeekSelection($('week-grid'));void persist();applied=true;
   if(shortcutRevision===target.revision)showShortcut(target.title,target.detail);
 }finally{
   if(weekSelection===job)weekSelection=null;
   if(!applied && current() && interruptedRate===rateChoice){library.settings.rate=engine.playbackRate;renderControls();}
   if(!applied && shortcutRevision===job.choice.revision)clearShortcut();
   finish();
   renderControls();
 }
}
async function selectTeacher(id,chosenSong){
 const owner=library.teachers.find(t=>t.id===id);
 if(!owner)return;
 const fromHome=homeOpen,sameTeacher=id===library.selectedTeacher,ticket=++navigationId;
 if(fromHome){
   await homeStop;if(ticket!==navigationId)return;
   homeOpen=false;renderView();
 }
 const requested=owner.tracks.find(s=>s.id===chosenSong);
 const next=requested||(sameTeacher?owner.tracks.find(s=>s.id===library.selectedTrack):null)||owner.tracks.find(s=>s.hasAudio)||owner.tracks[0];
 const changed=!sameTeacher || (next?.id||null)!==library.selectedTrack,wasWarmup=isWarmup();
 if(!fromHome&&!changed&&!wasWarmup){
   if(library.lastLessonTeacherId!==id){library.lastLessonTeacherId=id;await persist();render();}
   return;
 }
 const returnChanged=library.lastLessonTeacherId!==id;
 library.lastLessonTeacherId=id;
 library.playbackMode='lesson';library.selectedTeacher=id;library.selectedTrack=next?.id||null;
 if(changed)library.selectedWeek=0;
 // Remember the choice even if another navigation interrupts the pending fade or file load.
 if(returnChanged)void persist();
 if(homeNeedsLoad||wasWarmup||changed||!fromHome||activeTrackId!==next?.id){
   const request=switching+1;
   await loadCurrent({resetRate:!fromHome||changed||wasWarmup});
   if(request!==switching||homeOpen)return;
 }
 render();await persist();
}
async function selectTrack(id){
 if(id===lessonTrack()?.id&&!isWarmup()){if(!$('empty-upload-panel').hidden)$('player-empty-drop').focus();return;}
 library.playbackMode='lesson';library.selectedTrack=id;library.selectedWeek=0;
 const request=switching+1;
 await loadCurrent();
 if(request!==switching||homeOpen)return;
 render();void persist();
}
async function selectWarmup(id){
 const fromHome=homeOpen,ticket=++navigationId;
 if(fromHome){await homeStop;if(ticket!==navigationId)return;homeOpen=false;renderView();}
 const next=library.warmupTracks.find(s=>s.id===id)||library.warmupTracks[0];
 const unchanged=isWarmup()&&next?.id===track()?.id;
 if(unchanged&&!fromHome)return;
 library.playbackMode='warmup';library.selectedWarmupTrack=next?.id||null;
 if(!unchanged||homeNeedsLoad||activeTrackId!==next?.id){
   const request=switching+1;
   await loadCurrent({resetRate:!unchanged});
   if(request!==switching||homeOpen)return;
 }
 render();await persist();
}
function chooseAudio(mode){if(isImporting||restoring){toast('진행 중인 음원 작업이 끝나면 파일을 선택해 주세요.');return;}importMode=mode;$('audio-input').value='';$('audio-input').click();}
function isAudioFile(file){
 return file?.type?.startsWith('audio/')||file?.type?.split(';')[0].toLowerCase()==='video/webm'||/\.(mp3|wav|wave|flac|m4a|aac|ogg|opus|aif|aiff|webm)$/i.test(file?.name||'');
}
// Drop and picker share one destination captured before inspecting the original files.
function directAudioTarget(){
 return {warmup:isWarmup(),teacherId:teacher()?.id,trackId:track()?.id,source:switching,
   wasPlaying:engine.isPlaying||engine.state==='starting'||engine.state==='stopping'||engine.rateChanging||warmupQueue.busy};
}
let directQueue=Promise.resolve(),directPending=0;
function addPlayerAudio(files,target=directAudioTarget(),{weeks,builtInPractice=false,canCommit,throwOnError=false,sourceUrl,sourceCredit}={}){
 const list=Array.from(files),panel=$('empty-upload-panel'),status=$('player-file-status');
 function report(message,error=false){
   if(!homeOpen && !panel.hidden && target.warmup===isWarmup() && (target.warmup||target.teacherId===teacher()?.id))status.textContent=message;
   else toast(message,error);
 }
 function reject(message){if(throwOnError)throw new Error(message);report(message,true);}
 if(!list.length)return;
 if(!list.every(isAudioFile))return reject('음원 파일을 선택해 주세요. 캡처는 자료 가져오기에서 추가할 수 있어요.');
 if(!firstSourceResolved || ((isImporting||restoring)&&!directPending))return reject('진행 중인 작업이 끝나면 음원을 추가해 주세요.');
 directPending++;
 async function save(){
   isImporting=true;emptyUploadPending=true;panel.setAttribute('aria-busy','true');renderEmptyPlayer();
   const owner=target.warmup?null:library.teachers.find(t=>t.id===target.teacherId);
   try{
     if(!target.warmup&&!owner)throw new Error('음원을 추가할 수업이 없어졌습니다. 선생님을 다시 선택해 주세요.');
     report(list.length===1?'음원을 연결하고 있습니다…':list.length+'곡을 목록에 추가하고 있습니다…');
     const rows=[],media=new Map(),errors=[];
     const slot=owner?.tracks.find(t=>t.id===target.trackId && !t.hasAudio);
     for(const file of list){
       try{
         const [metadata,identity]=await Promise.all([inspectImportFile(file),readTrackIdentity(file,owner?.name||'')]);
         const trackId=rows.length===0?slot?.id:undefined;
         // Preset week ranges (the test track) apply only to the first class song.
         const preset=weeks&&!target.warmup&&rows.length===0?{weeks}:{};
         rows.push({teacherId:owner?.id,warmup:target.warmup,trackId,fillIfEmpty:Boolean(trackId),createNew:!trackId,file,builtInPractice,...identity,titleEdited:false,artistEdited:false,...preset,sourceUrl,sourceCredit});
         media.set(file,metadata);
       }catch(error){errors.push(error.message);}
     }
     if(!rows.length)throw new Error(errors.join(' '));
     if(canCommit&&!canCommit())throw new Error('추가할 곡 목록이 바뀌었어요. 저장한 MP3를 원하는 목록에서 다시 선택해 주세요.');
     const {audio}=await storeMaterials(rows,media,{keepSavedRanges:true});
     const first=audio[0].id,current=track();
     const sameView=!homeOpen && !target.home && target.source===switching && target.warmup===isWarmup() && (target.warmup||target.teacherId===teacher()?.id);
     const idle=!target.wasPlaying && !engine.isPlaying && !engine.rateChanging && !warmupQueue.busy && !['starting','stopping','pausing'].includes(engine.state);
     if(sameView && idle && (!target.warmup || !activeBlob)){
       if(target.warmup)library.selectedWarmupTrack=first;
       else {library.selectedTrack=first;if(first!==target.trackId)library.selectedWeek=0;}
       await loadCurrent({resetRate:false});
       await persist();
     }else if(target.warmup && isWarmup() && current && !warmupQueue.busy)prefetchWarmup();
     render();
     const text=rows.length===1?'‘'+rows[0].file.name+'’ 음원을 추가했습니다.':rows.length+'곡을 목록에 추가했습니다.';
     toast(errors.length?text+' '+errors.join(' '):text,errors.length>0);
     navigator.storage?.persist?.().catch(()=>{});
   }catch(error){if(throwOnError)throw error;report(error.message||'음원을 추가하지 못했습니다.',true);}
   finally{
     directPending--;isImporting=directPending>0;emptyUploadPending=isImporting;if(!isImporting)panel.removeAttribute('aria-busy');renderEmptyPlayer();renderQueueControls();miniPlayer.sync();
   }
 }
 directQueue=directQueue.then(save,save);
 return directQueue;
}
async function inspectImportFile(file){
 if(!file.size)throw new Error(`${file.name}: 비어 있는 파일입니다.`);
 const info=await inspectAudio(file);
 // Check browser decoding before committing the file, leaving an existing track intact on error.
 const probe=new Audio();probe.muted=true;probe.preload='metadata';const url=URL.createObjectURL(file);
 let duration;
 try{duration=await new Promise((resolve,reject)=>{const timeout=setTimeout(()=>{cleanup();reject(new Error(`${file.name}: 음원을 읽는 데 시간이 오래 걸립니다. 지원 형식을 확인해 주세요.`));},20000);const cleanup=()=>{clearTimeout(timeout);probe.onloadedmetadata=null;probe.onerror=null;};probe.onloadedmetadata=()=>{cleanup();Number.isFinite(probe.duration)&&probe.duration>0?resolve(probe.duration):reject(new Error(`${file.name}: 곡 길이를 확인할 수 없습니다.`));};probe.onerror=()=>{cleanup();reject(new Error(`${file.name}: 이 브라우저에서 지원하지 않는 음원입니다.`));};probe.src=url;});}finally{probe.removeAttribute('src');probe.load();URL.revokeObjectURL(url);}
 return {audioInfo:info,duration};
}
async function connectFile(file,owner,targetTrack,inspected,{resetRanges=false}={}){
 const [metadata,identity]=await Promise.all([inspected||inspectImportFile(file),readTrackIdentity(file,owner?.name || '')]);
 const row={teacherId:owner?.id,warmup:!owner,trackId:targetTrack?.id,createNew:!targetTrack,file,...identity,titleEdited:false,artistEdited:false,
   resetLessonRanges:!!owner&&resetRanges};
 const {touched}=await storeMaterials([row],new Map([[file,metadata]]),{keepSavedRanges:true});
 const [id]=touched;
 const song=allLibraryTracks(library).find(item=>item.id===id);
 if(song)analyzeWaveform(song,file);
 return id;
}
async function importAudio(files){
 if(importMode==='add'||importMode==='warmup')return addPlayerAudio(files);
 if(isImporting||restoring){toast('현재 음원 작업이 끝난 뒤 다시 선택해 주세요.');return;}isImporting=true;
 warmupQueue.cancel();
 const inputFiles=[...files].filter(isAudioFile);
 if(!inputFiles.length){toast('음원 파일을 선택해 주세요.',true);isImporting=false;return;}
 $('connect-audio').disabled=true;
 const mode=importMode, importingWarmup=mode==='warmup'||mode==='warmup-connect',teacherId=teacher().id,currentSongId=track()?.id;
 let count=0;const errors=[];let firstImported=null,firstLessonImported=null;
 try{
  await engine.pause();
  for(const file of inputFiles){
   const normalized=file.name.normalize('NFC').toLowerCase();
   const targetTeacher=library.teachers.find(item=>item.id===teacherId);
   const pool=importingWarmup?library.warmupTracks:mode==='bulk'?allLibraryTracks(library):(targetTeacher?.tracks || []);
   const replacing=inputFiles.length===1 && (mode==='connect' || mode==='warmup-connect');
   const targetTrack=replacing ? pool.find(item=>item.id===currentSongId) :
     pool.find(item=>[item.expectedFile,item.fileName].some(name=>name?.normalize('NFC').toLowerCase()===normalized));
   const owner=targetTrack ? library.teachers.find(item=>item.tracks.some(song=>song.id===targetTrack.id)) :
     (importingWarmup ? null : targetTeacher);
   if(!targetTrack && !importingWarmup && !owner){errors.push('선생님을 다시 선택해 주세요.');break;}
   toast(`${file.name} 연결 중…`);
   try{
    const id=await connectFile(file,owner,targetTrack);
    count++;firstImported??=id;
    if(owner?.id===teacherId)firstLessonImported??=id;
   }catch(error){errors.push(error.message);}

  }
  if(importingWarmup&&firstImported){library.playbackMode='warmup';library.selectedWarmupTrack=firstImported;}
  else if(!importingWarmup&&firstLessonImported&&(!library.selectedTrack||mode==='add')){library.playbackMode='lesson';library.selectedTeacher=teacherId;library.selectedTrack=firstLessonImported;library.selectedWeek=0;}
  await loadCurrent();await persist();render();
  if(errors.length)toast(`${count}곡 연결 완료. ${errors.join(' ')}`,true);else toast(importingWarmup?`준비운동곡 ${count}곡을 연결했습니다. 기본 1배속으로 재생해요.`:`${count}곡을 연결했습니다. 주차를 고르고 재생하세요.`);
  navigator.storage?.persist?.().catch(()=>{});
 }finally{isImporting=false;$('connect-audio').disabled=false;renderQueueControls();miniPlayer.sync();}
}
let disposeOutputMeters;
function showModal(title,html,eyebrow='LESSON LOOP'){
 disposeOutputMeters?.();disposeOutputMeters=null;
 trimAnalysisAbort?.abort();trimAnalysisAbort=null;
 const dialog=$('modal');
 changeDialogPanel(dialog,()=>{
   $('modal-title').textContent=title;$('modal-eyebrow').textContent=eyebrow;
   $('modal-body').innerHTML=html;
   if(!dialog.open)dialog.showModal();
 });
}
function closeModal(){trimAnalysisAbort?.abort();trimAnalysisAbort=null;$('modal').close();}
function stopClock(seconds){
 const ms=Math.round(seconds*1000);
 const fraction=String(ms%1000).padStart(3,'0').replace(/0+$/,'');
 return formatTime(Math.floor(ms/1000))+(fraction?'.'+fraction:'');
}
function stopBounds(song,index){
 const duration=sourceDuration(song);
 if(duration>0)return effectivePlaybackRange(song,'lesson',index,duration);
 // A teacher can set the marker before connecting the original recording.
 const week=song.weeks[index];
 const start=Math.max(week.start,song.trim?.start||0),end=Math.min(week.end??Infinity,song.trim?.end??Infinity);
 return {start,end,valid:end-start>=.1-1e-9,warning:'이 주차와 앞뒤 자르기 구간을 확인해 주세요.'};
}
function inStopBounds(value,range){
 return range.valid && Number.isFinite(value) && value-range.start>=.1-1e-9 && value<=range.end+1e-9;
}
function liveMarkerPosition(song,index){
 if(isWarmup()||sourceSwitching||restoring||practiceSelection||!activeBlob||!song||activeTrackId!==song.id||library.selectedWeek!==index||
    !(engine.duration>0)||engine.rateChanging||['empty','loading','positioning','stopping','pausing','error'].includes(engine.state))return null;
 const seconds=Math.floor(engine.currentTime*1000)/1000;
 return inStopBounds(seconds,stopBounds(song,index))?seconds:null;
}
function renderMarkerPins(song,index){
 const layer=$('stop-marker-layer'),duration=sourceDuration(song),item=song?.weeks[index];
 const visible=!isWarmup() && item && activeTrackId===song.id && activeBlob && duration>0;
 const points=visible?getWeekStopMarkers(item).filter(value=>inStopBounds(value,stopBounds(song,index))):[];
 const signature=JSON.stringify([song?.id,index,duration,points,item?.stopAt,item?.stopEnabled,weekOnlyEnabled(),lessonPracticeMode()]);
 if(signature===layer.dataset.signature)return;
 closeMarkerMenu();
 const focused=layer.contains(document.activeElement)?document.activeElement.dataset.stopMarker:null;
 layer.dataset.signature=signature;
 layer.hidden=!points.length;
 layer.innerHTML=points.map((value,i)=>{
   const gapLeft=(value-(points[i-1]??0))/duration*50,gapRight=((points[i+1]??duration)-value)/duration*50;
   const active=!lessonPracticeActive() && !weekOnlyEnabled() && item.stopEnabled===true && item.stopAt===value;
   const label=stopClock(value)+' 정지 마커';
   return `<span class="stop-marker-pin" style="left:${value/duration*100}%;--gap-left:${gapLeft}cqw;--gap-right:${gapRight}cqw"><button type="button" aria-haspopup="dialog" data-stop-marker="${value}" aria-pressed="${active}" aria-label="${label}" title="${label} · 눌러서 편집 · 끌어서 이동 · 우클릭으로 삭제"></button></span>`;
 }).join('');
 if(focused!=null)layer.querySelector(`[data-stop-marker="${focused}"]`)?.focus({preventScroll:true});
}
function saveMarkerChange(defer=false){
 deferredMarker=defer;
 applyLoop();renderWeeks();renderControls();drawWaveform();
 return persist();
}
function captureMarker(){
 if($('add-stop-marker').disabled)return;
 const song=lessonTrack(),index=library.selectedWeek;
 const seconds=liveMarkerPosition(song,index);
 if(seconds===null){
   toast('주차 시작점보다 0.1초 이상 뒤에서 주차 끝 시간까지 마커를 추가할 수 있어요.');return;
 }
 const starting=engine.state==='starting',live=starting||engine.isPlaying;
 if(!selectWeekStopMarker(song.weeks[index],seconds))return;
 resetLessonPractice('free');
 teacher().weekOnly=false;
 // Arming the captured source time starts its tail on this pass. Segment completion cues the week.
 saveMarkerChange().catch(fail);
 if(starting && engine.state==='starting')engine.stop(week().start).catch(fail);
 toast(stopClock(seconds)+' 마커 추가'+(live?' · 주차 시작점으로 돌아갑니다.':''));
}
function markerContext(button){
 const song=lessonTrack(),index=library.selectedWeek,item=song?.weeks[index],seconds=Number(button.dataset.stopMarker);
 if(!button.isConnected||!item||homeOpen||isWarmup()||sourceSwitching||restoring||practiceSelection||waveTrim.active||
    !activeBlob||activeTrackId!==song.id||!getWeekStopMarkers(item).includes(seconds))return null;
 return {song,index,seconds,button,source:switching,...stopBounds(song,index),duration:sourceDuration(song)};
}
function markerIsCurrent(target){
 return target && !homeOpen && !isWarmup() && !sourceSwitching && !restoring && !practiceSelection && target.source===switching &&
   lessonTrack()===target.song && target.index===library.selectedWeek && activeTrackId===target.song.id &&
   getWeekStopMarkers(target.song.weeks[target.index]).includes(target.seconds);
}
function closeMarkerMenu(restoreFocus=false){
 const target=markerMenuTarget;
 $('stop-marker-menu').hidden=true;markerMenuTarget=null;
 if(restoreFocus && target?.button.isConnected)target.button.focus({preventScroll:true});
}
function openMarkerMenu(target,x,y){
 const menu=$('stop-marker-menu'),rect=target.button.getBoundingClientRect();
 markerMenuTarget=target;menu.hidden=false;
 const action=$('delete-stop-marker');
 action.textContent=stopClock(target.seconds)+' 마커 삭제';
 menu.style.left=Math.max(4,Math.min(x??rect.left,innerWidth-menu.offsetWidth-4))+'px';
 menu.style.top=Math.max(4,Math.min(y??rect.bottom,innerHeight-menu.offsetHeight-4))+'px';
 action.focus({preventScroll:true});
}
function savePinChange(target,playbackChanged){
 if(playbackChanged && !lessonPracticeActive() && !weekOnlyEnabled()){
   const item=target.song.weeks[target.index];
   return saveMarkerChange(item.stopEnabled && engine.isPlaying && (deferredMarker || item.stopAt<=engine.currentTime));
 }
 renderWeekStop(target.song,target.index);
 return persist();
}
async function deleteMarker(target){
 if(!markerIsCurrent(target))return false;
 const item=target.song.weeks[target.index],wasActive=item.stopAt===target.seconds && item.stopEnabled;
 closeMarkerMenu();
 if(!removeWeekStopMarker(item,target.seconds))return false;
 const saved=await savePinChange(target,wasActive);
 if(saved)toast(stopClock(target.seconds)+' 마커를 삭제했습니다.');
 return saved;
}
function markerTimeValue(text){
 const value=text.trim();
 return /^\d+\.\d{1,3}$/.test(value)?Number(value):parseTime(value);
}
function changeMarker(target,value,enable){
 if(!markerIsCurrent(target))return {error:'선택한 주차의 마커를 다시 열어 주세요.'};
 const item=target.song.weeks[target.index],range=stopBounds(target.song,target.index);
 if(!inStopBounds(value,range))return {error:'마커 시간은 '+stopClock(range.start+.1)+'부터 '+stopClock(range.end)+'까지 입력할 수 있어요.'};
 const wasSelected=item.stopAt===target.seconds,wasEnabled=wasSelected && item.stopEnabled===true;
 if(!moveWeekStopMarker(item,target.seconds,value))return {error:'같은 시간에 다른 마커가 있어요.'};
 let activationChanged=false;
 if(enable===true){
   resetLessonPractice('free');
   selectWeekStopMarker(item,value);teacher().weekOnly=false;activationChanged=true;
 }else if(enable===false && wasEnabled){item.stopEnabled=false;activationChanged=true;}
 return {saved:savePinChange(target,activationChanged || wasEnabled && value!==target.seconds)};
}
function editMarkerTime(target){
 const item=target.song.weeks[target.index],initiallyEnabled=item.stopEnabled===true && item.stopAt===target.seconds && !lessonPracticeActive() && !weekOnlyEnabled();
 showModal('정지 마커 편집',`<form id="marker-edit-form"><p class="modal-note">${esc(target.song.title)} · ${target.index+1}주차 · ${stopClock(target.start+.1)} – ${stopClock(target.end)}</p>
   <label class="form-field" for="marker-edit-at"><span>마커 시간</span><input id="marker-edit-at" type="text" spellcheck="false" autocomplete="off" value="${stopClock(target.seconds)}" required aria-describedby="marker-edit-error"></label>
   <p class="modal-note">밀리초까지 입력할 수 있어요. 예를 들어 1분 3.125초는 1:03.125로 입력하세요.</p>
   <label class="week-stop-switch"><input type="checkbox" id="marker-edit-enabled" ${initiallyEnabled?'checked':''}>이 마커부터 페이드아웃하고 정지</label>
   <p class="form-error" id="marker-edit-error" role="alert"></p>
   <div class="modal-actions"><button class="text-button" type="button" id="marker-edit-delete">마커 삭제</button><button class="secondary-button" type="button" id="marker-edit-cancel">취소</button><button class="primary-button" id="marker-edit-save">저장</button></div></form>`);
 const form=$('marker-edit-form'),at=$('marker-edit-at'),enabled=$('marker-edit-enabled'),error=$('marker-edit-error');
 $('marker-edit-cancel').onclick=closeModal;
 $('marker-edit-delete').onclick=async()=>{
   if(!markerIsCurrent(target))return;
   const saved=await deleteMarker(target);
   if(form.isConnected&&$('modal').open){closeModal();if(saved)($('stop-marker-layer').querySelector('button')||$('edit-week-stop')).focus({preventScroll:true});}
 };
 at.focus();at.select();
 at.oninput=()=>{error.textContent='';};
 form.onsubmit=async event=>{
   event.preventDefault();
   if($('marker-edit-save').disabled)return;
   const value=at.value.trim()===stopClock(target.seconds)?target.seconds:markerTimeValue(at.value);
   const change=changeMarker(target,value,initiallyEnabled===enabled.checked?undefined:enabled.checked);
   if(change.error){error.textContent=change.error;at.focus();return;}
   $('marker-edit-save').disabled=true;
   const saved=await change.saved;
   if(form.isConnected && $('modal').open){
     closeModal();
     $('stop-marker-layer').querySelector(`[data-stop-marker="${value}"]`)?.focus({preventScroll:true});
     if(saved)toast(stopClock(value)+' 마커를 저장했습니다.');
   }
 };
}
function renderWeekStop(song,index){
 const button=$('edit-week-stop');
 renderMarkerPins(song,index);
 $('add-stop-marker').classList.toggle('hidden',isWarmup());
 button.classList.toggle('hidden',isWarmup());
 if(isWarmup())return;
 const item=song?.weeks[index];
 const enabled=item?.stopEnabled===true;
 const active=enabled && !lessonPracticeActive() && !weekOnlyEnabled() && inStopBounds(item.stopAt,stopBounds(song,index));
 const status=lessonPracticeActive()?(lessonPracticeMode()==='normal'?'주차 반복 중':lessonPracticeMode()==='review'?'누적 복습 반복 중':'파트 반복 중'):active?(deferredMarker?'다음 재생 · ':'')+stopClock(item.stopAt):enabled?'시간 확인':'꺼짐';
 button.disabled=!item;
 button.dataset.active=String(active);
 button.setAttribute('aria-label',`${index+1}주차 자동 정지 설정 · ${status}`);
 $('week-stop-summary').textContent=status;
}
function editWeekStop(){
 const song=lessonTrack(),index=library.selectedWeek;
 if(isWarmup()||!song?.weeks[index])return;
 const item=song.weeks[index],bounds=stopBounds(song,index);
 const rangeLabel=bounds.valid
   ? `${stopClock(bounds.start)} – ${Number.isFinite(bounds.end)?stopClock(bounds.end):'곡 끝까지'}`
   : bounds.warning;
 const editing={...item,stopMarkers:getWeekStopMarkers(item)};
 const remembered=Number.isFinite(item.stopAt)?item.stopAt:null;
 const draft=remembered??(bounds.valid&&Number.isFinite(bounds.end)?bounds.end:null);
 showModal(`${index+1}주차 자동 정지`,`<form id="week-stop-form">
   <p class="modal-note"><strong>${esc(song.title)}</strong> · ${esc(rangeLabel)}</p>
   <label class="week-stop-switch"><input type="checkbox" id="week-stop-enabled" ${item.stopEnabled?'checked':''}>이 주차에 자동 정지 사용</label>
   <div class="week-stop-fields"><label class="form-field" for="week-stop-at"><span>페이드아웃 시작 시간</span>
     <input id="week-stop-at" type="text" autocomplete="off" spellcheck="false" placeholder="분:초" value="${draft===null?'':stopClock(draft)}"></label>
     <button type="button" class="secondary-button" id="week-stop-current">현재 위치 사용</button></div>
   <section id="stop-marker-section" class="stop-marker-section" hidden><h3>저장한 마커</h3><div id="stop-marker-list" class="stop-marker-list" role="group" aria-label="저장한 정지 마커"></div></section>
   <p class="modal-note">재생 중 M 또는 ‘마커 추가’를 누르면 그 위치를 저장하고 바로 페이드아웃한 뒤 주차 시작점으로 돌아갑니다. 다시 재생하면 선택한 마커부터 음량이 줄어듭니다. ‘자유 재생’에서는 주차 끝을 지나 곡 끝까지 듣거나, 저장한 정지 마커부터 페이드아웃할 수 있어요.</p>
   <p id="week-stop-error" class="form-error" role="alert"></p>
   <div class="modal-actions"><button type="button" id="week-stop-cancel" class="secondary-button">취소</button>
     <button type="submit" id="week-stop-save" class="primary-button">저장</button></div></form>`,'LESSON LOOP');
 const form=$('week-stop-form'),enabled=$('week-stop-enabled'),at=$('week-stop-at'),current=$('week-stop-current'),error=$('week-stop-error');
 let timeEdited=false,editingFrom=remembered;
 function inputValue(){
   return editingFrom!==null && at.value.trim()===stopClock(editingFrom)?editingFrom:markerTimeValue(at.value);
 }
 function position(){return liveMarkerPosition(song,index);}
 function renderChoices(){
   const points=getWeekStopMarkers(editing);
   $('stop-marker-section').hidden=!points.length;
   $('stop-marker-list').innerHTML=points.map(value=>`<div class="stop-marker-row"><button type="button" data-choose-marker="${value}" aria-pressed="${enabled.checked && inputValue()===value}" aria-label="${stopClock(value)} 마커 선택"><span class="marker-glyph" aria-hidden="true"></span>${stopClock(value)}</button><button type="button" data-remove-marker="${value}" aria-label="${stopClock(value)} 마커 삭제">삭제</button></div>`).join('');
 }
 function syncChoice(){
   for(const row of $('stop-marker-list').querySelectorAll('[data-choose-marker]'))row.setAttribute('aria-pressed',String(enabled.checked && inputValue()===Number(row.dataset.chooseMarker)));
 }
 $('stop-marker-list').onclick=event=>{
   const choose=event.target.closest('[data-choose-marker]'),remove=event.target.closest('[data-remove-marker]');
   if(choose){editingFrom=Number(choose.dataset.chooseMarker);at.value=stopClock(editingFrom);enabled.checked=true;timeEdited=true;error.textContent='';syncChoice();}
   if(remove){
     const value=Number(remove.dataset.removeMarker),currentValue=inputValue();
     removeWeekStopMarker(editing,value);
     if(value===currentValue || value===editingFrom){at.value='';editingFrom=null;enabled.checked=false;timeEdited=false;}
     error.textContent='';renderChoices();($('stop-marker-list').querySelector('button')||at).focus();
   }
 };
 renderChoices();
 function updateCapture(){current.disabled=position()===null;}
 const offTime=engine.on('timeupdate',updateCapture),offState=engine.on('statechange',updateCapture);
 $('modal').addEventListener('close',()=>{offTime();offState();},{once:true});
 at.oninput=()=>{enabled.checked=true;timeEdited=true;error.textContent='';syncChoice();};
 enabled.onchange=()=>{error.textContent='';syncChoice();};
 current.onclick=()=>{
   const seconds=position();
   if(seconds===null){updateCapture();return;}
   at.value=stopClock(seconds);timeEdited=true;enabled.checked=true;error.textContent='';syncChoice();
 };
 updateCapture();
 $('week-stop-cancel').onclick=closeModal;
 form.onsubmit=async event=>{
   event.preventDefault();
   if($('week-stop-save').disabled)return;
   if(isWarmup()||lessonTrack()?.id!==song.id||library.selectedWeek!==index){closeModal();return;}
   const target=lessonTrack(),currentWeek=target.weeks[index],range=stopBounds(target,index);
   const value=inputValue(),valid=inStopBounds(value,range);
   if((enabled.checked||timeEdited)&&!valid){
     error.textContent=!range.valid?range.warning:`시작점보다 0.1초 이상 뒤${Number.isFinite(range.end)?', '+stopClock(range.end)+' 이내':''}의 시간을 입력하세요. 예를 들어 30.5초는 0:30.5로 입력합니다.`;
     at.focus();return;
   }
   if(valid && (enabled.checked||timeEdited)){
     if(editingFrom!==null && !moveWeekStopMarker(editing,editingFrom,value)){
       error.textContent='같은 시간에 다른 마커가 있어요.';at.focus();return;
     }
     selectWeekStopMarker(editing,value);
     editingFrom=value;
   }
   if(enabled.checked){resetLessonPractice('free');teacher().weekOnly=false;}
   currentWeek.stopMarkers=getWeekStopMarkers(editing);
   if(Number.isFinite(editing.stopAt))currentWeek.stopAt=editing.stopAt;
   else delete currentWeek.stopAt;
   currentWeek.stopEnabled=enabled.checked;
   const defer=engine.isPlaying && enabled.checked && (deferredMarker || value<=engine.currentTime);
   $('week-stop-save').disabled=true;
   await saveMarkerChange(defer);
   if(!form.isConnected||!$('modal').open)return;
   if(persistenceOK)closeModal();
   else {error.textContent='이 기기에 저장하지 못했습니다. 저장 공간을 확인하고 다시 시도해 주세요.';$('week-stop-save').disabled=false;}
 };
}
async function saveSongTrim(id,trim,requireActive=false){
 if(restoring||isImporting)throw new Error('음원 연결이 끝나면 다시 저장해 주세요.');
 const source=switching;
 const song=allLibraryTracks(library).find(item=>item.id===id);
 if(!song || (requireActive && track()?.id!==id))return false;
 const active=track()?.id===id && activeTrackId===id;
 const duration=sourceDuration(song), end=trim.end??duration;
 if(!Number.isFinite(trim.start)||trim.start<0||(trim.end!==null&&!Number.isFinite(trim.end)) ||
    (duration>0 && (end>duration+.01 || end-trim.start<.1-1e-9)))
   throw new Error('시작과 끝을 원본 길이 안에서 0.1초 이상 띄워 주세요.');
 warmupQueue.cancel();warmupQueue.invalidate(id);
 if(active && (!await engine.pause() || source!==switching))return false;
 if(allLibraryTracks(library).find(item=>item.id===id)!==song)return false;
 song.trim={start:trim.start,end:trim.end};
 reconcileWeekStops(song);
 if(active && activeBlob){
  deferredMarker=false;
  const p=plannedRange(),full=effectivePlaybackRange(song,'warmup',0,duration);
  applyLoop();
  if(full.valid)await engine.preparePosition(p.valid?p.start:full.start);
 }
 await persist();render();prefetchWarmup();
 if(!persistenceOK)throw new Error('재생 범위를 기기에 저장하지 못했습니다.');
 toast('이 곡의 앞뒤 재생 범위를 저장했습니다.');
 return true;
}
async function editPlayRange(song=track()){
 if(!song)return;
 warmupQueue.cancel();await engine.pause();
 let duration=sourceDuration(song),draft={start:song.trim?.start||0,end:song.trim?.end??null};
 const active=track()?.id===song.id;
 showModal('앞뒤 무음 다듬기',`<div class="trim-editor"><p class="modal-note"><strong>${esc(song.title)}</strong> · 파형의 양 끝을 움직이거나 시간을 입력하세요.</p><div class="trim-original-note">원본 음원을 그대로 보관하고 지정한 범위만 재생합니다. 수업 주차 시간은 원본 시간 기준으로 유지됩니다.</div><div class="trim-waveform-wrap" id="trim-wave" style="--trim-start:0;--trim-end:1"><canvas id="trim-waveform" aria-hidden="true"></canvas><div class="trim-selected-region" aria-hidden="true"></div><button type="button" class="trim-handle is-start" data-trim-boundary="start" aria-label="재생 시작점 조절"></button><button type="button" class="trim-handle is-end" data-trim-boundary="end" aria-label="재생 종료점 조절"></button></div><div class="trim-summary" id="trim-summary"></div><form id="trim-form" data-track-id="${esc(song.id)}"><div class="trim-time-grid"><label for="trim-start">재생 시작<input id="trim-start" type="text" inputmode="decimal" value="${timeText(draft.start)}" required autocomplete="off"></label><label for="trim-end">재생 종료<input id="trim-end" type="text" inputmode="decimal" value="${draft.end===null?'':timeText(draft.end)}" placeholder="곡 끝까지" autocomplete="off"></label></div><div class="trim-point-actions"><button type="button" class="secondary-button" id="trim-start-current" ${active?'':'disabled'}>현재 위치를 시작으로</button><button type="button" class="secondary-button" id="trim-end-current" ${active?'':'disabled'}>현재 위치를 끝으로</button></div><div class="trim-tools"><button type="button" class="trim-detect-button" id="trim-detect">앞뒤 무음 찾기</button><button type="button" class="text-button" id="trim-reset">전체 범위로 되돌리기</button></div><p class="trim-detect-status" id="trim-detect-status" role="status">무음 찾기는 제안만 표시합니다. 확인한 뒤 저장해 주세요.</p><p class="form-error" id="trim-error" role="alert"></p><div class="modal-actions"><button type="button" class="secondary-button" id="trim-cancel">취소</button><button class="primary-button" id="trim-save" type="submit">재생 범위 저장</button></div></form></div>`,'PLAY RANGE');
 const startInput=$('trim-start'),endInput=$('trim-end'),wave=$('trim-wave');
 const sampleTrimWaveform=createWaveformSampler();
 const values=()=>({start:parseTime(startInput.value),end:endInput.value.trim()?parseTime(endInput.value):null});
 const paint=()=>{
  if(!wave.isConnected)return;
  const value=values(),end=value.end??duration;
  if(value.start===null||(endInput.value.trim()&&value.end===null)){ $('trim-summary').textContent='분:초 형식으로 시간을 입력하세요.';return; }
  wave.style.setProperty('--trim-start',duration?Math.min(1,value.start/duration):0);
  wave.style.setProperty('--trim-end',duration?Math.min(1,end/duration):1);
  $('trim-summary').textContent=duration&&end>value.start?`${timeText(value.start)} – ${timeText(end)} · ${timeText(end-value.start)} 재생 · 앞 ${timeText(value.start)}, 뒤 ${timeText(Math.max(0,duration-end))} 제외`:duration?'종료 시간은 시작 시간보다 뒤여야 합니다.':'음원을 연결하면 파형과 길이를 확인할 수 있어요.';
  const canvas=$('trim-waveform'),rect=canvas.getBoundingClientRect(),dpr=window.devicePixelRatio||1;
  canvas.width=Math.max(1,Math.round(rect.width*dpr));canvas.height=Math.max(1,Math.round(rect.height*dpr));
  const c=canvas.getContext('2d'),count=Math.max(1,Math.floor(rect.width/2.5)),w=canvas.width,h=canvas.height;
  c.clearRect(0,0,w,h);
  const colors=waveColors(),bars=sampleTrimWaveform(song.waveform,song.peaks,count),step=w/count;
  for(let i=0;i<count;i++){
   const t=i/count*duration;
   c.fillStyle=t>=value.start && t<=end ? colors.active : colors.base;
   paintWaveformBar(c,i*step,h/2,Math.max(1,step-.75*dpr),h*.9,bars[i]);
  }
 };
 const assign=(start,end)=>{startInput.value=timeText(start);endInput.value=end===null?'':timeText(end);paint();};
 startInput.oninput=endInput.oninput=paint;
 $('trim-start-current').onclick=()=>assign(engine.currentTime,values().end);
 $('trim-end-current').onclick=()=>assign(values().start??0,engine.currentTime);
 $('trim-reset').onclick=()=>{assign(0,null);$('trim-detect-status').textContent='전체 범위를 표시했습니다. 저장하면 적용됩니다.';};
 $('trim-cancel').onclick=closeModal;
 let dragging=null;
 const place=(event,boundary)=>{
  if(!duration)return;const rect=wave.getBoundingClientRect(),time=Math.round(Math.max(0,Math.min(1,(event.clientX-rect.left)/rect.width))*duration*100)/100,value=values(),end=value.end??duration,start=value.start??0;
  if(boundary==='start')assign(Math.max(0,Math.min(time,end-.1)),value.end);else assign(start,Math.max(start+.1,Math.min(duration,time)));
 };
 wave.onpointerdown=event=>{if(!duration)return;const v=values(),rect=wave.getBoundingClientRect(),point=(event.clientX-rect.left)/rect.width*duration;dragging=event.target.closest('[data-trim-boundary]')?.dataset.trimBoundary||(Math.abs(point-(v.start||0))<=Math.abs(point-(v.end??duration))?'start':'end');event.preventDefault();wave.setPointerCapture(event.pointerId);place(event,dragging);};
 wave.onpointermove=event=>{if(dragging)place(event,dragging);};wave.onpointerup=wave.onpointercancel=()=>{dragging=null;};
 wave.querySelectorAll('[data-trim-boundary]').forEach(handle=>handle.onkeydown=event=>{if(!duration||!['ArrowLeft','ArrowRight','Home','End'].includes(event.key))return;event.preventDefault();const v=values(),step=event.shiftKey?1:.1,isStart=handle.dataset.trimBoundary==='start',current=isStart?v.start??0:v.end??duration,time=event.key==='Home'?0:event.key==='End'?duration:current+(event.key==='ArrowRight'?step:-step);if(isStart)assign(Math.max(0,Math.min(time,(v.end??duration)-.1)),v.end);else assign(v.start??0,Math.min(duration,Math.max((v.start??0)+.1,time)));});
 $('trim-detect').onclick=async()=>{
  const button=$('trim-detect');button.disabled=true;$('trim-save').disabled=true;$('trim-detect-status').textContent='앞뒤 무음을 분석하고 있어요. 스피커로 재생하지 않습니다.';
  trimAnalysisAbort?.abort();const controller=new AbortController();trimAnalysisAbort=controller;
  try{const blob=await getAudio(song.id);if(!blob)throw new Error('먼저 이 곡의 음원을 연결해 주세요.');const result=await analyzeSilence(blob,{signal:controller.signal});if(controller.signal.aborted||$('trim-form')?.dataset.trackId!==song.id)return;duration=result.duration;assign(result.start,result.end>=duration-.01?null:result.end);$('trim-detect-status').textContent=result.changed?'앞뒤 무음 후보를 표시했습니다. 음악 시작과 끝을 확인한 뒤 저장해 주세요.':'제외할 만한 앞뒤 무음이 없어 전체 범위를 표시했습니다.';}
  catch(error){if(error.name!=='AbortError'&&$('trim-detect-status'))$('trim-detect-status').textContent=error.message;}
  finally{if(trimAnalysisAbort===controller)trimAnalysisAbort=null;if(button.isConnected){button.disabled=false;if($('trim-save'))$('trim-save').disabled=false;}}
 };
 $('trim-form').onsubmit=async event=>{
  event.preventDefault();const value=values(),end=value.end??duration;
  if(value.start===null||(endInput.value.trim()&&value.end===null)||value.start<0||(value.end!==null&&value.end-value.start<.1)||(duration&&(value.start>=duration||end>duration+.01||end-value.start<.1))){$('trim-error').textContent='시작·종료 시간을 확인해 주세요. 최소 0.1초 이상 남겨야 합니다.';return;}
  try{if(await saveSongTrim(song.id,value))closeModal();}
  catch(error){if($('trim-error'))$('trim-error').textContent=error.message;}
 };
 requestAnimationFrame(paint);
 if(song.hasAudio && !hasDetailedWaveform(song.waveform)){
  const blob=activeTrackId===song.id && activeBlob ? activeBlob : await getAudio(song.id);
  if(blob && wave.isConnected){
   await analyzeWaveform(song,blob);
   paint();
  }
 }
}

function deleteWarmup(song){
 if(!song)return;
 const id=song.id;
 showModal('준비운동곡을 삭제할까요?',`<p class="modal-note">목록에서 ‘${esc(song.title)}’ 곡과 이 기기에 저장한 음원을 삭제합니다.</p><p id="warmup-delete-error" role="alert" class="form-error"></p><div class="modal-actions"><button type="button" class="secondary-button" id="warmup-delete-cancel">취소</button><button type="button" class="primary-button" id="warmup-delete-confirm">곡 삭제</button></div>`);
 $('warmup-delete-cancel').onclick=closeModal;
 $('warmup-delete-confirm').onclick=async event=>{
   const confirm=event.currentTarget,index=library.warmupTracks.findIndex(s=>s.id===id);
   if(index<0){closeModal();return;}
   confirm.disabled=true;
   try{
     const active=isWarmup()&&track()?.id===id;
     // Fade a playing song out before it disappears, so the class is never cut off.
     if(active){await fadeOutIfPlaying();warmupQueue.cancel();await engine.pause();}
     if(active||warmupQueue.cache?.id===id)warmupQueue.invalidate(id);
     const snapshot={song:structuredClone(song),index,blob:await memoryCopy(await getAudio(id),song.fileName),selected:library.selectedWarmupTrack===id};
     await deleteAudio(id);discardWaveformJob(id);
     library.warmupTracks=library.warmupTracks.filter(s=>s.id!==id);
     if(library.selectedWarmupTrack===id)library.selectedWarmupTrack=(library.warmupTracks[index]||library.warmupTracks[index-1])?.id||null;
     if(active)await loadCurrent({resetRate:false});
     await persist();render();
     if(!warmupQueue.busy && isWarmup())prefetchWarmup();
     closeModal();offerUndo(`‘${song.title}’ 준비운동곡을 삭제했습니다.`,()=>restoreDeletedWarmup(snapshot));
   }catch(error){$('warmup-delete-error').textContent=error.message||'삭제하지 못했습니다. 다시 시도해 주세요.';confirm.disabled=false;}
 };
}
function initSchedulePicker(original){
 const box=$('schedule-picker');
 const initial=schedulePickerValues(original);
 const options=(values,suffix)=>values.map(value=>`<option value="${value}">${value}${suffix}</option>`).join('');
 box.innerHTML=`<fieldset class="schedule-days"><legend>수업 요일</legend><div>${[...'월화수목금토일'].map(day=>
   `<label><input type="checkbox" name="weekday" value="${day}" aria-label="${day}요일" ${initial.weekdays.includes(day)?'checked':''}><span>${day}</span></label>`).join('')}</div></fieldset>
   <fieldset class="schedule-time"><legend>시작 시간</legend><div>
   <select id="schedule-period" aria-label="오전 또는 오후"><option>오전</option><option>오후</option></select>
   <select id="schedule-hour" aria-label="시"><option value="">시간 미정</option>${options(Array.from({length:12},(_,i)=>i+1),'시')}</select>
   <select id="schedule-minute" aria-label="분">${options(Array.from({length:60},(_,i)=>String(i).padStart(2,'0')),'분')}</select></div></fieldset>
   <p class="schedule-preview" aria-live="polite"></p>`;
 const period=$('schedule-period'),hour=$('schedule-hour'),minute=$('schedule-minute'),preview=box.querySelector('p');
 period.value=initial.period;hour.value=initial.hour;minute.value=String(initial.minute).padStart(2,'0');
 let changed=false;
 function read(){
   if(!changed) return original;
   const days=Array.from(box.querySelectorAll('input:checked'),input=>input.value+'요일');
   if(!days.length && hour.value) throw new Error('수업할 요일을 선택해 주세요.');
   return [days.join('·'),hour.value && `${period.value} ${hour.value}:${minute.value}`].filter(Boolean).join(' ');
 }
 function refresh(){
   minute.disabled=!hour.value;
   try{preview.textContent=read() || '요일 미정';}catch(error){preview.textContent=error.message;}
 }
 box.onchange=()=>{changed=true;refresh();};refresh();
 return read;
}
async function saveClassManagement(profile,rows){
 if(isImporting||restoring)throw new Error('진행 중인 음원 작업이 끝나면 저장해 주세요.');
 isImporting=true;
 try{
  const media=new Map();let reload=false;
  const previouslySelected=track()?.id;
  for(const row of rows){
   const old=allLibraryTracks(library).find(song=>song.id===row.trackId);
   const info=row.file?await inspectImportFile(row.file):null;
   if(info)media.set(row.file,info);
   const duration=info?.duration||(old?sourceDuration(old):0);
   // A direct audio replacement may retain old ranges; newly edited ranges must fit the source.
   for(const [i,w] of (row.weeks||[]).entries()){
    if(!w)continue;
    const previous=old?.weeks?.[i];
    if(previous && w.start===previous.start && w.end===previous.end)continue;
    if(duration && (w.start>=duration || (w.end!==null && w.end>duration+.01)))
      throw Object.assign(new Error(`‘${row.title??old?.title}’ ${i+1}주차가 음원 길이 ${timeText(duration)}를 벗어났습니다.`),{weekField:w.start>=duration?'start':'end'});
    if(row.trackId===previouslySelected && i===library.selectedWeek)reload=true;
   }
   if(row.trackId===previouslySelected && row.file)reload=true;
  }
  const {touched}=await storeMaterials(rows,media,{classProfile:profile,keepSavedRanges:true});
  const ids=[...touched],createdId=ids[rows.findIndex(row=>row.createNew)];
  const newClass=profile?.createNew;
  if(newClass)library.lastLessonTeacherId=profile.id;
  const editedOwner=profile?.id??rows[0]?.teacherId;
  const firstClassSong=createdId&&!library.selectedTrack&&editedOwner===library.selectedTeacher;
  if(newClass||firstClassSong){
   library.playbackMode='lesson';library.selectedTeacher=editedOwner;library.selectedTrack=createdId||null;library.selectedWeek=0;
  }
  if(newClass||firstClassSong||reload||previouslySelected!==track()?.id){
   warmupQueue.cancel();await loadCurrent({resetRate:false});
  }
  if(newClass||firstClassSong)await persist();
  render();toast('변경 사항을 저장했습니다.');
  return {createdId};
 }finally{isImporting=false;renderQueueControls();miniPlayer.sync();}
}
async function saveWeekRange(ownerId,trackId,index,startText,endText){
 const song=lessonTrack();
 if(homeOpen||isWarmup()||teacher()?.id!==ownerId||!song||song.id!==trackId||
    !Number.isInteger(index)||!song.weeks?.[index]||sourceSwitching){
  throw new Error('편집할 수업과 곡을 다시 선택해 주세요.');
 }
 // Patch one week in the same transaction used by class management.
 const fields=[];
 fields[index]={start:startText,end:endText};
 const weeks=readManualWeeks(fields,song.weeks);
 if(weeks[index].start===song.weeks[index].start&&weeks[index].end===song.weeks[index].end)return;
 await saveClassManagement(null,[{teacherId:ownerId,trackId,weeks}]);
}
function closeWeekTimeEditor(restoreFocus=false){
 const form=$('week-time-form');
 if(!form)return;
 const entry=form.parentElement;
 entry.classList.remove('is-editing-time');
 form.remove();
 if(restoreFocus)entry.querySelector('[data-edit-week]').focus({preventScroll:true});
}
function editWeekRange(pencil){
 const index=Number(pencil.dataset.editWeek),song=lessonTrack(),range=song?.weeks?.[index];
 if(!range||!canEditWeekTime())return;
 closeWeekTimeEditor();
 const ownerId=teacher().id,trackId=song.id,entry=pencil.closest('.week-entry');
 const form=document.createElement('form');
 form.id='week-time-form';form.className='week-time-inline';form.noValidate=true;
 form.dataset.owner=ownerId;form.dataset.track=trackId;form.dataset.weekIndex=String(index);
 form.dataset.originalStart=String(range.start);form.dataset.originalEnd=String(range.end);
 form.setAttribute('aria-label',`${index+1}주차 시간 수정`);
 form.innerHTML=`<div class="week-time-fields">
   <label><span>시작</span><input name="start" type="text" inputmode="decimal" placeholder="0:00" autocomplete="off" spellcheck="false" title="시작 시간 · 103은 1분 3초입니다"></label>
   <i aria-hidden="true">–</i>
   <label><span>끝</span><input name="end" type="text" inputmode="decimal" placeholder="곡 끝" autocomplete="off" spellcheck="false" title="끝 시간 · 비우면 곡 끝까지 재생합니다"></label>
  </div><p class="week-time-error" id="week-time-error" role="alert" hidden></p>
  <div class="week-time-actions"><button type="button" data-week-time-cancel>취소</button><button type="submit">저장</button></div>`;
 entry.classList.add('is-editing-time');entry.append(form);
 const {start,end}=form.elements,errorText=form.querySelector('[role=alert]');
 start.value=formatWeekField(range.start);end.value=formatWeekField(range.end);
 enableWeekTimeShortcuts(form);
 start.focus();start.select();
 form.querySelector('[data-week-time-cancel]').onclick=()=>closeWeekTimeEditor(true);
 form.onkeydown=event=>{
   if(event.key==='Escape'&&!event.isComposing){
     event.preventDefault();event.stopPropagation();
     if(form.getAttribute('aria-busy')!=='true')closeWeekTimeEditor(true);
   }
 };
 form.oninput=()=>{
   errorText.hidden=true;
   for(const field of [start,end]){field.removeAttribute('aria-invalid');field.removeAttribute('aria-describedby');}
 };
 form.onsubmit=async event=>{
   event.preventDefault();
   if(form.getAttribute('aria-busy')==='true')return;
   form.setAttribute('aria-busy','true');
   start.readOnly=end.readOnly=true;
   const cancel=form.querySelector('[data-week-time-cancel]');
   cancel.disabled=true;
   try{
     await saveWeekRange(ownerId,trackId,index,start.value,end.value);
     if(form.isConnected)closeWeekTimeEditor(form.contains(document.activeElement));
   }catch(error){
     if(!form.isConnected)return;
     errorText.textContent=error.message||'주차 시간을 저장하지 못했어요.';
     errorText.hidden=false;
     const field=form.elements.namedItem(error.weekField);
     if(field){
       field.setAttribute('aria-invalid','true');field.setAttribute('aria-describedby',errorText.id);
       field.focus();field.select();
     }
   }finally{
     form.removeAttribute('aria-busy');start.readOnly=end.readOnly=false;cancel.disabled=false;
   }
 };
}
function manageClass({creating=false,warmup=isWarmup(),songId,teacherId,tab,focusWeek,focusRecord=false,schedule=''}={}){
 closeWeekTimeEditor();
 const owner=library.teachers.find(item=>item.id===teacherId)||teacher();
 // A new class may start with a weekday chosen (from that day's add button on the home screen).
 const profile=warmup?null:creating?{id:uid(),name:'',schedule,createNew:true}:
   {id:owner.id,name:owner.name,schedule:owner.schedule||'',weekRecords:displayedWeekRecords(owner),createNew:false};
 const songs=warmup?library.warmupTracks:creating?[]:owner.tracks;
 const firstRegistration=creating && homeOpen && library.teachers.every(isExampleClass);
 const onFirstClassSaved=firstRegistration?async()=>{
   try{await selectTeacher(profile.id);}catch(error){fail(error);return;}
   if(!homeOpen && teacher()?.id===profile.id && !$('empty-upload-panel').hidden)$('player-empty-drop').focus();
 }:null;
 openClassManager({classProfile:profile,warmup,tracks:songs,onFirstClassSaved,focusWeek:focusWeek??(creating?0:library.selectedWeek),focusRecord,
  songId:songId||(warmup?library.selectedWarmupTrack:library.selectedTrack),
  initialTab:tab||(warmup?'song':'teacher'),initSchedulePicker,save:saveClassManagement,
  openTool(action,id,fromTab,ownerId){
   if(action==='new-teacher'){manageClass({creating:true,warmup:false});return;}
   const currentOwner=library.teachers.find(item=>item.id===ownerId);
   const song=(warmup?library.warmupTracks:currentOwner?.tracks||[]).find(item=>item.id===id);
   const back=()=>manageClass({warmup,songId:id,teacherId:currentOwner?.id,tab:fromTab});
   if(isImporting||restoring){toast('음원 작업이 끝나면 다시 열어 주세요.');back();return;}
   if(action==='import')showMaterials();
   else if(action==='trim'&&song)editPlayRange(song).catch(fail);
   else if(action==='delete-song'&&song){if(warmup)deleteWarmup(song);else showDeleteSong(currentOwner,song);}
   else if(action==='delete-class'&&currentOwner)showDeleteClass(currentOwner);
   else {back();return;}
   $('modal').addEventListener('close',back,{once:true});
  }
 });
}
function showDeleteSong(t,song){
 showModal('이 곡을 삭제할까요?',`<p class="modal-note">${esc(song.title)}의 기기 저장본과 4주차 구간이 삭제됩니다. 원래 음원 파일은 그대로 유지되고, 10초 안에는 되돌릴 수 있습니다.</p><div class="modal-actions"><button class="secondary-button" id="song-delete-cancel">취소</button><button class="primary-button" id="song-delete-confirm">곡 삭제</button></div>`);
 $('song-delete-cancel').onclick=closeModal;
 $('song-delete-confirm').onclick=async event=>{
  const confirm=event.currentTarget;confirm.disabled=true;
  try{
   const active=track()?.id===song.id;
   // Fade a playing song out before it disappears, so the class is never cut off.
   if(active){await fadeOutIfPlaying();await engine.pause();}
   const snapshot={song:structuredClone(song),index:t.tracks.findIndex(s=>s.id===song.id),blob:await memoryCopy(await getAudio(song.id),song.fileName),
     selected:library.selectedTrack===song.id,week:library.selectedWeek};
   await deleteAudio(song.id);discardWaveformJob(song.id);t.tracks=t.tracks.filter(s=>s.id!==song.id);
   if(active){library.selectedTrack=t.tracks[0]?.id||null;library.selectedWeek=0;await loadCurrent();}
   await persist();render();closeModal();
   offerUndo(`‘${song.title}’ 곡을 삭제했습니다.`,()=>restoreDeletedSong(t.id,snapshot));
  }catch(error){confirm.disabled=false;fail(error);}
 };
}
const playingNow=()=>engine.isPlaying||['starting','stopping','pausing'].includes(engine.state)||engine.rateChanging||Boolean(warmupQueue?.busy);
async function fadeOutIfPlaying(){if(playingNow())await stopPlayback().catch(()=>{});}
const durationText=seconds=>Number.isFinite(seconds)&&seconds>0?formatTime(Math.floor(seconds)):'—';
// Keep deleted audio in memory, so an undo works even after the stored copy is gone.
async function memoryCopy(blob,name){
 if(!blob)return null;
 const bytes=await blob.arrayBuffer();
 return new File([bytes],blob.name||name||'audio',{type:blob.type||'audio/mpeg',lastModified:blob.lastModified||Date.now()});
}
let undoTimer=0;
function hideUndo(){
 clearTimeout(undoTimer);
 const box=$('undo-toast');$('undo-toast-action').onclick=null;
 if(box.matches?.(':popover-open'))box.hidePopover();
 box.hidden=true;
}
// Content outside an open modal dialog is inert, so the notice lives in the topmost one.
function undoHost(){
 try{return [...document.querySelectorAll('dialog[open]')].filter(dialog=>dialog.matches(':modal')).at(-1)||document.body;}
 catch{return document.body;}
}
function showUndoBox(){
 const box=$('undo-toast'),host=undoHost();
 if(box.parentElement!==host){if(box.matches?.(':popover-open'))box.hidePopover();host.append(box);}
 box.hidden=false;
 // As a popover it is drawn above the dialog that holds it.
 try{if(!box.matches?.(':popover-open'))box.showPopover?.();}catch{}
}
function offerUndo(message,restore){
 hideUndo();$('toast').classList.remove('show');
 $('undo-toast-text').textContent=message;
 $('undo-toast-action').onclick=()=>{hideUndo();restore().catch(fail);};
 showUndoBox();
 undoTimer=setTimeout(hideUndo,10000);
}
// When the dialog holding the notice closes, move it to the next one (or the page) so it stays usable.
for(const dialog of document.querySelectorAll('dialog'))dialog.addEventListener('close',()=>{
 if(!$('undo-toast').hidden&&dialog.contains($('undo-toast')))showUndoBox();
});
async function restoreDeletedSong(teacherId,snapshot){
 if(isImporting||restoring)throw new Error('진행 중인 작업이 끝나면 다시 시도해 주세요.');
 const owner=library.teachers.find(t=>t.id===teacherId);
 if(!owner)throw new Error('수업이 없어 곡을 되돌릴 수 없습니다.');
 if(owner.tracks.some(s=>s.id===snapshot.song.id))return;
 isImporting=true;
 try{
  if(snapshot.blob)await putAudio(snapshot.song.id,snapshot.blob);
  owner.tracks.splice(Math.min(Math.max(snapshot.index,0),owner.tracks.length),0,snapshot.song);
  // Reopen it only while this class is on screen and nothing is playing.
  if(snapshot.selected&&!homeOpen&&!isWarmup()&&library.selectedTeacher===owner.id&&!playingNow()){
   library.selectedTrack=snapshot.song.id;library.selectedWeek=snapshot.week;await loadCurrent({resetRate:false});
  }
  await persist();render();toast(`‘${snapshot.song.title}’ 곡을 되돌렸습니다.`);
 }finally{isImporting=false;renderQueueControls();miniPlayer.sync();}
}
async function restoreDeletedWarmup(snapshot){
 if(isImporting||restoring)throw new Error('진행 중인 작업이 끝나면 다시 시도해 주세요.');
 if(library.warmupTracks.some(s=>s.id===snapshot.song.id))return;
 isImporting=true;
 try{
  if(snapshot.blob)await putAudio(snapshot.song.id,snapshot.blob);
  library.warmupTracks.splice(Math.min(Math.max(snapshot.index,0),library.warmupTracks.length),0,snapshot.song);
  warmupQueue.invalidate(snapshot.song.id);
  if(snapshot.selected&&isWarmup()&&!homeOpen&&!playingNow()){library.selectedWarmupTrack=snapshot.song.id;await loadCurrent({resetRate:false});}
  else if(!library.selectedWarmupTrack)library.selectedWarmupTrack=snapshot.song.id;
  await persist();render();
  if(isWarmup()&&!warmupQueue.busy)prefetchWarmup();
  toast(`‘${snapshot.song.title}’ 준비운동곡을 되돌렸습니다.`);
 }finally{isImporting=false;renderQueueControls();miniPlayer.sync();}
}
// Replacing keeps the song, its records and (unless cleared) its ranges; only the audio changes.
let replaceTarget=null;
function chooseReplacement(song,warmup,ownerId){
 if(!song)return;
 if(isImporting||restoring){toast('진행 중인 음원 작업이 끝나면 파일을 선택해 주세요.');return;}
 replaceTarget={id:song.id,warmup,ownerId};
 const input=$('replace-audio-file');input.value='';input.click();
}
function confirmReplacement(song,owner,file,inspected,identity){
 const warmup=!owner,late=rangesBeyondDuration(song,inspected.duration,{warmup});
 const newInfo=[durationText(inspected.duration),[identity.title,identity.artist].filter(Boolean).join(' · ')].filter(Boolean).join(' · ');
 showModal('음원을 바꿀까요?',`<div class="replace-compare">
   <div><span>지금 음원</span><strong>${esc(song.fileName||song.title)}</strong><small>${durationText(song.duration)}</small></div>
   <div><span>새 음원</span><strong>${esc(file.name)}</strong><small>${esc(newInfo)}</small></div></div>
  ${late.length?`<p class="replace-warning">${esc(late.join(', '))} 시간이 새 음원(${durationText(inspected.duration)})보다 길어요. 비우고 새로 정하거나, 바꾼 뒤 수업 관리에서 고쳐 주세요.</p>`:''}
  <fieldset class="replace-ranges"><legend>${warmup?'앞뒤 자르기':'주차 시간'}</legend>
   <label><input type="radio" name="replace-ranges" value="keep" ${late.length?'':'checked'}> 그대로 두기</label>
   <label><input type="radio" name="replace-ranges" value="reset" ${late.length?'checked':''}> ${warmup?'앞뒤 자르기':'주차 시간·마커·앞뒤 자르기'} 비우고 새로 정하기</label></fieldset>
  <p class="modal-note">${warmup?'':'수업 기록은 그대로 남아요. '}곡명과 가수는 새 파일 기준으로 바뀌어요. 재생 중이면 페이드아웃한 뒤 바꿔요.</p>
  <div class="modal-actions"><button type="button" class="secondary-button" id="replace-cancel">취소</button><button type="button" class="primary-button" id="replace-confirm">음원 바꾸기</button></div>`);
 $('replace-cancel').onclick=closeModal;
 $('replace-confirm').onclick=async event=>{
  event.currentTarget.disabled=true;
  const reset=$('modal').querySelector('input[name="replace-ranges"]:checked')?.value==='reset';
  closeModal();
  await replaceSongAudio(song,owner,file,inspected,reset);
 };
}
async function replaceSongAudio(song,owner,file,inspected,resetRanges){
 if(isImporting||restoring){toast('진행 중인 음원 작업이 끝나면 다시 시도해 주세요.',true);return;}
 const warmup=!owner,active=track()?.id===song.id,hadAudio=song.hasAudio;
 isImporting=true;$('connect-audio').disabled=true;
 try{
  if(active){await fadeOutIfPlaying();warmupQueue.cancel();}
  if(warmup)warmupQueue.invalidate(song.id);
  const id=await connectFile(file,owner,song,inspected,{resetRanges});
  // Saving swaps in a new library object, so look the song up again before clearing its ranges.
  const updated=allLibraryTracks(library).find(s=>s.id===id);
  if(resetRanges&&updated){
   updated.trim={start:0,end:null};
  }
  if(active)await loadCurrent({resetRate:false});
  await persist();render();
  if(warmup&&isWarmup()&&!warmupQueue.busy)prefetchWarmup();
  toast(!hadAudio?'음원을 연결했습니다.':resetRanges?(warmup?'음원을 바꾸고 앞뒤 자르기를 비웠습니다.':'음원을 바꿨습니다. 주차 시간을 새로 정해 주세요.'):'음원을 바꿨습니다.');
 }catch(error){fail(error);}
 finally{isImporting=false;$('connect-audio').disabled=false;renderQueueControls();miniPlayer.sync();}
}
$('replace-audio-file').onchange=async event=>{
 const file=event.target.files?.[0],target=replaceTarget;
 event.target.value='';replaceTarget=null;
 if(!file||!target)return;
 const owner=target.warmup?null:library.teachers.find(t=>t.id===target.ownerId);
 const song=(target.warmup?library.warmupTracks:owner?.tracks||[]).find(s=>s.id===target.id);
 if(!song){toast('곡을 찾을 수 없습니다. 목록을 다시 열어 주세요.',true);return;}
 if(!isAudioFile(file)){toast('음원 파일을 선택해 주세요.',true);return;}
 try{
  toast('새 음원을 확인하고 있습니다…');
  const [inspected,identity]=await Promise.all([inspectImportFile(file),readTrackIdentity(file,owner?.name||'')]);
  if(!song.hasAudio){await replaceSongAudio(song,owner,file,inspected,false);return;}
  $('toast').classList.remove('show');
  confirmReplacement(song,owner,file,inspected,identity);
 }catch(error){fail(error);}
};
let songMenuTarget=null,songMenuClosed=null;
function closeSongMenu(){
 const menu=$('song-menu');
 if(menu.matches?.(':popover-open'))menu.hidePopover();
 menu.hidden=true;
 songMenuTarget?.button.setAttribute('aria-expanded','false');
}
function openSongMenu(button){
 // A click on the same button that just closed the menu (light dismiss) only closes it.
 if(songMenuClosed?.button===button&&performance.now()-songMenuClosed.time<300)return;
 const warmup=button.dataset.songWarmup==='true',owner=warmup?null:teacher();
 const song=(warmup?library.warmupTracks:owner?.tracks||[]).find(s=>s.id===button.dataset.songMenu);
 if(!song)return;
 closeSongMenu();
 const menu=$('song-menu');
 songMenuTarget={id:song.id,warmup,ownerId:owner?.id,button};
 $('song-menu-replace').textContent=song.hasAudio?'음원 교체':'음원 연결';
 menu.hidden=false;
 try{menu.showPopover?.();}catch{}
 const rect=button.getBoundingClientRect(),width=menu.offsetWidth,height=menu.offsetHeight;
 menu.style.left=`${Math.max(8,Math.min(rect.right-width,innerWidth-width-8))}px`;
 menu.style.top=`${rect.bottom+height+8>innerHeight?Math.max(8,rect.top-height-4):rect.bottom+4}px`;
 button.setAttribute('aria-expanded','true');
 menu.querySelector('button').focus({preventScroll:true});
}
$('song-menu').addEventListener('toggle',event=>{
 if(event.newState!=='closed')return;
 $('song-menu').hidden=true;
 if(songMenuTarget){songMenuTarget.button.setAttribute('aria-expanded','false');songMenuClosed={button:songMenuTarget.button,time:performance.now()};}
});
$('song-menu').addEventListener('keydown',event=>{
 const items=[...$('song-menu').querySelectorAll('button')],at=items.indexOf(document.activeElement);
 if(event.key==='ArrowDown'||event.key==='ArrowUp'){
  event.preventDefault();items[(at+(event.key==='ArrowDown'?1:-1)+items.length)%items.length].focus();
 }else if(event.key==='Escape'||event.key==='Tab'){
  if(event.key==='Escape')event.preventDefault();
  const trigger=songMenuTarget?.button;closeSongMenu();songMenuTarget=null;trigger?.focus({preventScroll:true});
 }
});
$('song-menu').onclick=event=>{
 const item=event.target.closest('[data-song-action]'),target=songMenuTarget;
 if(!item||!target)return;
 closeSongMenu();songMenuTarget=null;
 const owner=target.warmup?null:library.teachers.find(t=>t.id===target.ownerId);
 const song=(target.warmup?library.warmupTracks:owner?.tracks||[]).find(s=>s.id===target.id);
 if(!song)return;
 playlistEditTrigger=`[data-song-menu="${CSS.escape(song.id)}"]`;
 const action=item.dataset.songAction;
 if(action==='edit')manageClass({warmup:target.warmup,tab:'song',songId:song.id,teacherId:owner?.id});
 else if(action==='replace')chooseReplacement(song,target.warmup,owner?.id);
 else if(action==='delete'){if(target.warmup)deleteWarmup(song);else showDeleteSong(owner,song);}
};
function showDeleteClass(t){
 showModal('이 수업을 삭제할까요?',`<p class="modal-note">${esc(t.name)} 선생님의 수업과 연결된 ${t.tracks.length}곡의 기기 저장본, 주차 설정과 수업 기록이 삭제됩니다. 원래 음원 파일은 그대로 유지됩니다.</p><div class="modal-actions"><button class="secondary-button" id="delete-cancel">취소</button><button class="primary-button" id="confirm-delete">수업 삭제</button></div>`);
 $('delete-cancel').onclick=closeModal;
 $('confirm-delete').onclick=async()=>{await engine.pause();for(const s of t.tracks){await deleteAudio(s.id);discardWaveformJob(s.id);}library.teachers=library.teachers.filter(x=>x.id!==t.id);if(!library.teachers.length)library.teachers=[{id:uid(),name:'나의',schedule:'',tracks:[]}];library.selectedTeacher=library.teachers[0].id;library.selectedTrack=teacher().tracks[0]?.id||null;library.selectedWeek=0;await loadCurrent();await persist();render();closeModal();toast('수업을 삭제했습니다.');};
}
function renderAuxCountdown(){
 const countdown=$('aux-standby-countdown');
 const seconds=auxStandby.remainingSeconds;
 const text=seconds==null?'':`다음 신호 ${formatTime(seconds)}`;
 if(countdown.textContent!==text)countdown.textContent=text;
}
function lastAuxOutput(){
 const when=auxStandby.lastPulseAt;
 return when==null?'':'앱에서 마지막으로 보낸 시각 '+new Date(when).toLocaleTimeString('ko-KR',{hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'});
}
function renderAuxStandbySetting(){
 const button=$('aux-standby-toggle');
 const state=auxStandby.status;
 const [activity,detail]={
  off:['',`켜면 ${auxSignalDescription}`],
  waiting:['',auxSignalDescription],
  playing:['음악 재생 중',`음악이 완전히 멈추면 다음 신호까지 ${auxIntervalMinutes}분을 새로 셉니다.`],
  muted:['음소거','플레이어 볼륨이 0이라 신호도 멈췄습니다.'],
  'needs-gesture':['화면을 눌러 시작','화면을 누르거나 키를 누르면 스피커 유지 신호를 준비합니다.'],
  unavailable:['출력 불가','이 브라우저에서 AUX 유지 신호를 출력할 수 없습니다.']
 }[state];
 const activityLine=$('aux-standby-last');
 activityLine.hidden=!activity;
 activityLine.textContent=activity;
 const last=lastAuxOutput();
 button.dataset.status=state;
 button.setAttribute('aria-pressed',String(auxStandby.enabled));
 button.title=last?`${detail} ${last}.`:detail;
 $('aux-standby-description').textContent=button.title;
 $('aux-standby-status').textContent=auxStandby.enabled?'켬':'끔';
 $('aux-standby-countdown').hidden=state!=='waiting';
 renderAuxCountdown();
 refreshAuxPreview();
}
function refreshAuxPreview(){
 const preview=$('aux-preview');
 if(!preview)return;
 preview.disabled=auxStandby.status!=='waiting';
 const last=lastAuxOutput();
 const hint={
  off:'시험하려면 먼저 플레이어에서 ‘스피커 켜짐 유지’를 켜세요.',
  waiting:'‘신호 한 번 시험’을 누르면 브라우저에서 신호가 출력되고 OBS 방송에도 들어갈 수 있습니다.',
  muted:'플레이어가 음소거되어 있습니다.',
  playing:'음악을 멈추면 신호를 시험할 수 있습니다.',
  'needs-gesture':'화면을 누르거나 키를 누르면 신호를 시험할 수 있습니다.',
  unavailable:'현재 브라우저에서 신호를 보낼 수 없습니다.'
 };
 $('aux-preview-hint').textContent=[hint[auxStandby.status],last].filter(Boolean).join(' ');
}
function showSettings(){
 const nativeOutput=engine.outputMode==='native';
 const auxSection=`<section class="settings-section" aria-labelledby="aux-settings-title">
  <h3 id="aux-settings-title">스피커 켜짐 유지</h3>
  <p class="modal-note">${auxSignalDescription} 전체 음량을 낮추면 Boop도 작아집니다.</p>
  <div class="button-row">
   <button type="button" class="secondary-button" id="aux-preview" aria-describedby="aux-preview-hint">신호 한 번 시험</button>
  </div>
  <div id="aux-output-meter">
   <div class="aux-meter-caption"><span id="aux-output-label">유지 신호 앱 출력</span><small>최근 측정 피크 <span id="aux-output-peak">—</span></small></div>
   <div class="music-meter-display">
    <div id="aux-output-level" role="meter" aria-labelledby="aux-output-label" aria-valuemin="-96" aria-valuemax="0" aria-valuenow="-96" aria-valuetext="무음"><i></i></div>
    <span class="meter-scale" aria-hidden="true"><span>0</span><span>−48</span><span>−96</span></span><span id="aux-output-db">−∞ dBFS</span>
   </div>
  </div>
  <p class="modal-note" id="aux-preview-hint" role="status"></p>
 </section>`;
 const downloadSection=`<section class="settings-section" aria-labelledby="settings-mp3-title">
  <h3 id="settings-mp3-title">링크로 음원 받기</h3>
  <p class="modal-note">YouTube 링크를 넣으면 YTMP3가 새 탭에서 MP3 형식으로 열려요. MP3 파일 주소는 이 창에서 바로 받을 수 있어요.</p>
  <div class="button-row">
   <button type="button" class="secondary-button" id="settings-mp3-download" aria-haspopup="dialog" aria-controls="youtube-import-dialog">링크로 MP3 다운로드</button>
  </div>
 </section>`;
 showModal('재생 설정 · 백업',`${downloadSection}<div class="settings-section"><h3>부드러운 시작과 정지</h3><div class="setting-line"><label for="fade-setting">페이드 인·아웃 길이</label><select id="fade-setting">${[.3,.5,1,1.5,2,3,5].map(n=>`<option value="${n}" ${library.settings.fade===n?'selected':''}>${n.toFixed(1)}초</option>`).join('')}</select></div><p class="modal-note">재생은 시작점에서 볼륨만 서서히 커집니다. 정지는 볼륨이 서서히 작아진 뒤 선택한 주차의 시작점으로 돌아갑니다. 준비운동곡은 다듬은 시작점으로 돌아갑니다. 정지 중 재생을 누르면 시작점으로 이동한 뒤 다시 시작합니다.</p></div><div class="settings-section"><h3>음량 보정</h3><div class="setting-line"><label for="output-gain-setting">다른 플레이어와 음량 맞추기</label><select id="output-gain-setting">${[0,1,2,3].map(db=>`<option value="${db}" ${nativeOutput&&db>0?'disabled':''} ${library.settings.outputGainDb===db?'selected':''}>${db===0?'원음 (0 dB)':`+${db} dB`}</option>`).join('')}</select></div><p class="modal-note">${nativeOutput?'Safari 호환 재생은 브라우저 기본 출력을 사용합니다. 음량은 플레이어 볼륨으로 조절하고, 추가 증폭은 사용하지 않습니다.':'두 플레이어의 볼륨이 100%여도 크기가 다르게 들리면 조금씩 올려 맞추세요. 보정을 켜면 큰 소리의 피크를 제한합니다. 기본값은 원음이며, 음소거는 그대로 유지됩니다.'}</p></div>${musicOutputSection}${auxSection}<div class="settings-section"><h3>음원 일괄 연결</h3><p class="modal-note">수업 음원을 여러 개 선택하세요. 등록된 파일 이름과 같으면 해당 선생님 수업에 자동으로 연결됩니다.</p><button class="secondary-button" id="bulk-connect">${icon('upload')} 음원 여러 개 연결</button></div><div class="settings-section"><h3>내 수업 백업</h3><p class="modal-note">현재 브라우저에 저장됩니다. 기기를 바꾸거나 브라우저 데이터를 지우기 전에 백업해 주세요.</p><div class="button-row"><button class="secondary-button" id="export-settings">${icon('file')} 설정만 백업</button><button class="secondary-button" id="export-all">${icon('music')} 음원 포함 백업</button><button class="secondary-button" id="import-backup">${icon('upload')} 백업 불러오기</button></div><div id="backup-progress" class="backup-progress" role="status"></div></div><div class="note-box">음원은 원본 그대로 보관하고, 음질을 떨어뜨리는 압축 변환 없이 재생합니다. WAV·FLAC도 브라우저가 지원하면 연결할 수 있어요. 실제 출력 해상도는 브라우저·운영체제·오디오 장치 설정에 따르며, MP3를 고해상도로 변환하지는 않습니다.</div>`,'MAKE IT YOURS');
 const releaseMusic=monitorMusicOutput($('modal'),()=>engine);
 const auxMeter=monitorAuxOutput($('modal'),auxStandby);
 disposeOutputMeters=()=>{releaseMusic();auxMeter.dispose();};
 $('fade-setting').onchange=e=>{library.settings.fade=Number(e.target.value);engine.setFade(library.settings.fade);applyLoop();persist();renderControls();};
 $('output-gain-setting').onchange=e=>{library.settings.outputGainDb=Number(e.target.value);engine.setOutputGainDb(library.settings.outputGainDb);renderControls();persist();};
 $('aux-preview').onclick=()=>{
  if(auxStandby.preview()){
   auxMeter.reset();
   renderAuxCountdown();
   $('aux-preview-hint').textContent='시험 중입니다. 앱 출력과 OBS 음악 소스의 미터를 비교하세요.';
  }
 };
 refreshAuxPreview();
 $('settings-mp3-download').onclick=event=>{
  // Safari restores focus to the button when the download dialog closes.
  event.currentTarget.focus({preventScroll:true});
  openYouTubeImport();
 };
 $('bulk-connect').onclick=()=>{closeModal();chooseAudio('bulk');};
 $('export-settings').onclick=()=>exportBackup(false);
 $('export-all').onclick=()=>exportBackup(true);
 $('import-backup').onclick=()=>{$('backup-input').value='';$('backup-input').click();};
}
function helpIsOpen(){
 return Boolean($('guided-tour')?.open || ($('modal').open && $('restart-guided-tour')));
}
function guideStep(selector,title,text){
 return {title,text,target:()=>Array.from(document.querySelectorAll(selector)).find(element=>
   !element.closest('[hidden],[inert],[aria-hidden="true"]') && element.getClientRects().length &&
   getComputedStyle(element).visibility==='visible')};
}
function showGuidedHelp(){
 const help=$('open-help');
 const trigger=help.closest('[inert]') || !help.getClientRects().length ? $('toggle-sidebar') : help;
 const warm=isWarmup();
 const steps=[];
 if(homeOpen){
   steps.push(
     guideStep('.home-class-open','수업 고르기','요일별 카드에서 선생님 이름을 누르면 수업 플레이어가 열려요. 음원 파일은 해당 카드에 놓아 연결할 수 있어요.'),
     guideStep('#warmup-nav','준비운동부터 시작하기','준비운동곡을 누르면 여러 수업에서 함께 쓰는 재생목록이 열려요.'),
     guideStep('#home-add-teacher','선생님 추가하기','새 수업은 여기에서 선생님 이름을 입력하고 요일과 시간을 골라 등록하세요.'),
     guideStep('#open-settings','수업 자료 옮기기','다른 기기로 옮길 때는 설정에서 ‘음원 포함 백업’을 선택하세요.'));
 }else{
   steps.push(guideStep('#player-empty-drop','음원 연결하기',warm?
     '준비운동에 쓸 음원 파일들을 여기에 놓으세요. 놓은 곡들이 재생목록에 추가돼요.':
     '이 선생님의 음원 파일을 여기에 놓거나 눌러 선택하세요. 연결한 뒤 가이드를 다시 열면 주차와 재생 조작을 살펴볼 수 있어요.'),
     guideStep('#empty-test-track','테스트 음원으로 먼저 들어보기','가사 없는 2분 19초짜리 연습용 댄스곡을 곡 목록에 추가하고 1~4주차 시간도 채워요. 수업 음원 없이도 재생, 배속, 페이드를 미리 시험해 볼 수 있어요.'));
   if(warm){
     steps.push(
       guideStep('#compact-warmup-manage, #open-playlist','준비운동 재생목록 열기','곡을 추가하거나 순서를 바꿀 때 재생목록을 여세요.'),
       guideStep('#warmup-auto-next','다음 곡 이어 재생하기','다음 곡 자동재생을 켜면 곡이 끝날 때 다음 준비운동곡으로 넘어가요.'));
   }else{
     steps.push(
       guideStep('#week-grid .week-card.active','주차 선택하기','1~4주차 버튼이나 숫자 키로 연습할 구간의 시작점을 고르세요. 카드에 시작 시간과 끝 시간이 표시돼요.'),
       guideStep('#lesson-practice','주차와 파트 반복하기','‘주차 반복’이 기본이에요. 재생 중 Space를 누르면 그 위치를 마커로 저장하고 정지한 뒤 해당 파트를 반복할 준비를 해요. ‘1주차부터 반복’은 선택한 주차까지 이어서 복습하고, ‘파트 반복’에서는 저장한 구간을 고를 수 있어요.'),
       guideStep('#week-grid .week-entry:has(.active) [data-edit-week]','주차 시간 수정하기','연필을 누르면 카드 안에서 시작과 끝을 바로 고칠 수 있어요. 1분 3초는 103으로 입력하고 Enter로 저장하세요.'),
       guideStep('#teacher-list .teacher-entry.active .teacher-edit','수업 수정하기','선생님 이름 오른쪽 위의 연필을 누르면 수업 관리가 열려요. 음원과 곡 정보, 주차별 시간을 고칠 수 있어요.'));
   }
   steps.push(
     guideStep('#play','재생하고 멈추기',warm?'누르면 곡을 재생하고, 다시 누르면 페이드아웃하며 곡의 시작점으로 돌아가요.':'클릭하면 선택한 구간을 재생하고, 다시 클릭하면 마커를 추가하지 않고 페이드 정지해요. 파트 반복 중 Space도 마커를 늘리지 않고 재생과 정지만 해요.'),
     guideStep('.playback-clock','재생 시간 보기','큰 숫자는 현재 재생 위치예요. 곁에 곡 전체 길이가 표시돼요.'),
     guideStep('.speed-control .segmented','연습 속도 바꾸기','1×는 원래 속도, 0.8×는 음정을 유지한 느린 속도예요. Tab 키로도 바꿀 수 있어요.'));
   if($('empty-upload-panel').hidden)steps.push(guideStep('#sound-mixer, #open-sound-mixer','음향 조절하기','↑·↓ 키는 지금 곡의 음량을 5%p씩 바꾸고 저장해요. 모든 곡의 음량을 함께 바꾸려면 전체 음량 바를 직접 움직이세요. 페이드는 재생과 정지에 맞춰 움직여요.'));
   if(!warm)steps.push(guideStep('#lesson-practice [data-practice-end]','주차 반복 끝 옮기기','주차 반복이나 1주차부터 반복에서 끝 위치를 움직이면 이 주차의 반복 끝으로 저장돼요. ‘마커 편집’에서는 저장한 파트 마커를 이동하거나 켜고 끄고 삭제할 수 있어요.'));
   if($('empty-upload-panel').hidden)steps.push(guideStep('#desktop-tools-toggle, #compact-tools','수업 도구 열기','도구를 열어 자주 쓰지 않는 조작을 확인하세요. 큰 화면에서는 구간 이동, 마커, 음원 관리를 한곳에서 할 수 있어요.'));
   if(warm)steps.push(guideStep('#compact-return-lesson, #back-to-class','수업으로 이동하기',returnTeacher()?'준비운동을 마치면 선생님 이름을 눌러 수업으로 돌아가세요.':'수업 선택을 누르고 이어서 수업할 선생님을 고르세요.'));
 }
 startGuidedTour({steps,trigger,onReference:showHelp});
}
function showHelp(){
 showModal('수업과 준비운동을 한곳에서',`<ol class="guide-list"><li><div><strong>선생님과 주차를 선택하세요</strong>음원을 한 번 연결하고 1~4주차 구간을 저장하세요. 기본 ‘주차 반복’은 선택한 주차를 계속 반복하고, ‘1주차부터 반복’은 1주차 시작부터 선택한 주차 끝까지 이어서 반복합니다. 반복 끝 바를 옮기면 이 주차의 종료점으로 저장됩니다.</div></li><li><div><strong>Space로 파트 마커를 저장하세요</strong>주차 반복을 듣다가 Space를 누르면 페이드 전 위치를 저장하고 그 마커에서 끝나는 파트의 시작으로 돌아갑니다. 다음 Space로 그 파트를 계속 반복합니다. 파트 반복·복습·자유 재생·준비운동에서는 Space가 마커를 늘리지 않습니다. 클릭 정지에도 마커는 생기지 않습니다. ‘마커 편집’에서 위치와 활성 상태를 바꾸거나 삭제할 수 있어요.</div></li><li><div><strong>기존 정지 마커는 자유 재생에서 사용하세요</strong>음악을 들으며 M 또는 ‘마커 추가’를 누르면 그 지점에 마커가 찍히고, 음량이 서서히 줄어든 뒤 주차 시작점으로 돌아갑니다. 다시 재생해도 같은 마커부터 음량이 줄어듭니다. 정지 중에는 파형에서 위치를 고른 뒤 M으로 마커를 미리 넣을 수 있어요. 마커를 끌어서 옮기거나 클릭해서 시간을 수정하고, 우클릭해서 삭제할 수 있어요. 터치 화면에서는 ‘자동 정지’에서 마커를 관리하세요.</div></li><li><div><strong>준비운동곡을 순서대로 이어 재생하세요</strong>여러 파일을 한 번에 추가하고 ‘위로·아래로’로 순서를 정하세요. ‘다음 곡 자동재생’은 곡 끝에서 페이드로 다음 곡을 이어 줍니다. ‘목록 반복’은 마지막 곡 뒤 처음으로, ‘한 곡 반복’은 현재 곡만 반복합니다.</div></li><li><div><strong>앞뒤 무음을 다듬으세요</strong>‘앞뒤 자르기’에서 파형 양 끝을 움직이거나 시간을 입력하세요. ‘앞뒤 무음 찾기’는 후보를 제안합니다. 저장해야 적용되며 원본 음원과 주차 시간은 그대로 유지됩니다.</div></li><li><div><strong>재생과 정지는 직접 조작하세요</strong>정지하면 볼륨이 서서히 줄고 선택한 시작점으로 돌아갑니다. 기본 재생은 1배속이며 0.8배속에서도 음정을 유지합니다. 배속을 바꾸면 잠깐 페이드한 뒤 현재 위치에서 이어갑니다.</div></li></ol><div class="help-keys"><span><kbd>Space</kbd> 주차 반복 중 마커 저장·정지 / 그 외 재생·정지</span><span><kbd>Enter</kbd> 선택한 버튼 실행</span><span><kbd>1</kbd>–<kbd>4</kbd> 주차 선택</span><span><kbd>R</kbd> 선택한 시작점에서 재생</span><span><kbd>L</kbd> 주차 반복 ↔ 자유 재생 / 준비운동 한 곡 반복</span><span><kbd>Tab</kbd> 1배속 / 0.8배속</span><span><kbd>↑</kbd><kbd>↓</kbd> 곡 음량 ±5%p · 길게 눌러 연속 조절</span><span><kbd>Shift</kbd>+<kbd>Tab</kbd> 이전 항목으로 이동</span><span><kbd>←</kbd><kbd>→</kbd> 5초 이동</span></div><p class="modal-note">음원과 설정은 현재 브라우저에 저장됩니다. 온라인 표지는 연결한 파일명의 가수와 곡명으로 찾습니다. 다른 기기로 옮길 때는 ‘설정 · 백업’에서 음원 포함 백업을 내려받으세요.</p>`,'QUICK GUIDE');
 const restart=document.createElement('button');
 restart.type='button';restart.id='restart-guided-tour';restart.className='secondary-button';
 restart.textContent='단계별 안내 다시 보기';
 restart.onclick=()=>{closeModal();showGuidedHelp();};
 $('modal-body').prepend(restart);
}

async function exportBackup(includeAudio){
 const progress=$('backup-progress');if(progress)progress.textContent='백업 파일 준비 중…';
 try{
  const snapshot=structuredClone(library);
  // A settings backup also works from memory if local storage is unavailable.
  await saveChain.catch(()=>{});
  const stored=await readLibrary().catch(()=>null);
  const records=withStoredWeekRecords(snapshot,stored);
  const result={type:'lessonloop-backup',version:1,createdAt:new Date().toISOString(),library:persistenceOK?withStoredTrackSettings(records,stored):records,audio:[]};
  const missing=[];
  if(includeAudio){
    for(const song of allLibraryTracks(result.library)){
      const blob=await getAudio(song.id);
      if(!blob?.size){
        if(song.hasAudio || song.fileName)missing.push(song.title || song.fileName || '제목 없는 곡');
        continue;
      }
      const data=await new Promise((resolve,reject)=>{
        const reader=new FileReader();
        reader.onload=()=>resolve(reader.result);reader.onerror=()=>reject(reader.error);reader.readAsDataURL(blob);
      });
      result.audio.push({id:song.id,data,name:song.fileName||'audio',type:blob.type});
    }
  }
  const blob=new Blob([JSON.stringify(result)],{type:'application/json'});const url=URL.createObjectURL(blob);const a=document.createElement('a');a.href=url;a.download=`LessonLoop-${new Date().toLocaleDateString('sv-SE')}${includeAudio?'-음원포함':''}.lessonloop`;a.click();setTimeout(()=>URL.revokeObjectURL(url),10000);
  let message=includeAudio?`수업 설정과 음원 ${result.audio.length}곡을 백업했습니다.`:'수업 설정만 백업했습니다.';
  if(missing.length)message+=` 원본을 찾을 수 없는 ${missing.length}곡은 설정만 포함했습니다 (${missing.join(', ')}).`;
  if(progress)progress.textContent=message;
  if(!missing.length)toast('백업 파일을 내려받았습니다.');
  else if(!progress?.isConnected)toast(message,true);
 }catch(error){fail(error);if(progress)progress.textContent='백업하지 못했습니다.';}
}
async function importBackup(file){
 if(isImporting||restoring){toast('현재 음원 작업이 끝난 뒤 백업을 불러와 주세요.');return;}
 try{
  const value=validateBackup(JSON.parse(await file.text()));
  showModal('백업을 불러올까요?',`<p class="modal-note">${value.library.teachers.length}개 수업과 ${(value.audio||[]).length}개 음원을 불러옵니다. 현재 수업 설정은 백업의 설정으로 바뀝니다. 기존 설정이 필요하면 먼저 백업해 주세요.</p><div class="modal-actions"><button class="secondary-button" id="restore-cancel">취소</button><button class="primary-button" id="restore-confirm">백업 불러오기</button></div>`);
  $('restore-cancel').onclick=showSettings;
  $('restore-confirm').onclick=async()=>{
   if(isImporting||restoring){toast('현재 음원 작업이 끝난 뒤 백업을 불러와 주세요.');return;}
   warmupQueue.cancel();warmupQueue.invalidate();for(const id of waveformJobs.keys())discardWaveformJob(id);restoring=true;$('restore-confirm').disabled=true;
   try{
    await engine.pause();
    // Validate all embedded payloads before mutating the current library.
    const blobs=(value.audio||[]).map(a=>{const raw=atob(a.data.split(',')[1]);return {id:a.id,blob:new Blob([Uint8Array.from(raw,c=>c.charCodeAt(0))],{type:a.type||'audio/mpeg'})};});
    const savedNames=new Map((value.audio||[]).filter(a=>a.name && a.name!=='audio').map(a=>[a.id,a.name]));
    for(const song of allLibraryTracks(value.library)) {
      if(!song.fileName && savedNames.has(song.id)) song.fileName=savedNames.get(song.id);
    }
    const nextLibrary=prepareLibrary(value.library);
    nextLibrary.settings={rate:1,volume:Number.isFinite(Number(nextLibrary.settings?.volume))?Math.max(0,Math.min(1,Number(nextLibrary.settings?.volume))):.8,fade:[.3,.5,1,1.5,2,3,5].includes(nextLibrary.settings?.fade)?nextLibrary.settings.fade:1,repeat:false,warmupRepeat:nextLibrary.settings?.warmupRepeat===true,warmupAutoNext:nextLibrary.settings?.warmupAutoNext!==false,warmupListRepeat:nextLibrary.settings?.warmupListRepeat===true,outputGainDb:[0,1,2,3].includes(nextLibrary.settings?.outputGainDb)?nextLibrary.settings.outputGainDb:0};
    const nextTeacher=nextLibrary.teachers.find(t=>t.id===nextLibrary.selectedTeacher)||nextLibrary.teachers[0];
    nextLibrary.selectedTeacher=nextTeacher.id;nextLibrary.selectedTrack=(nextTeacher.tracks.find(s=>s.id===nextLibrary.selectedTrack)||nextTeacher.tracks[0])?.id||null;nextLibrary.selectedWeek=Math.max(0,Math.min(3,Math.trunc(nextLibrary.selectedWeek)||0));
    const incomingIds=new Set(blobs.map(a=>a.id)),previousTracks=new Map(allLibraryTracks(library).map(song=>[song.id,song]));
    for(const song of allLibraryTracks(nextLibrary)){
      if(incomingIds.has(song.id)){song.hasAudio=true;continue;}
      song.hasAudio=!!(await getAudio(song.id));
      if(song.hasAudio){
        // A settings-only restore keeps this device's file, even if the backup used another song under the same ID.
        const previous=previousTracks.get(song.id);
        if(!sameSourceRecording(song,previous)){
          setTrackSource(song,previous);
          if(previous?.recordingId)song.recordingId=previous.recordingId;
          else delete song.recordingId;
        }
        if(hasDetailedWaveform(previous?.waveform))song.waveform=previous.waveform;
        else delete song.waveform;
        if(previous?.peaks?.length)song.peaks=previous.peaks;
        else delete song.peaks;
      }
    }
    restoring=true;await saveChain.catch(()=>{});await restoreLibrary(nextLibrary,blobs);warmupQueue.invalidate();library=nextLibrary;restoring=false;
    applySettings();await loadCurrent();render();closeModal();toast('수업과 구간을 불러왔습니다.');
   }catch(error){restoring=false;renderQueueControls();miniPlayer.sync();fail(error);if($('restore-confirm'))$('restore-confirm').disabled=false;}
  };
 }catch(error){fail(error instanceof SyntaxError?new Error('백업 파일을 읽을 수 없습니다.'):error);}
}
$('go-home').onclick=showHome;
$('home-add-teacher').onclick=()=>manageClass({creating:true,warmup:false});
$('teacher-list').onclick=e=>{
 const edit=e.target.closest('[data-edit-teacher]');
 if(edit){editTeacherClass(edit.dataset.editTeacher);return;}
 const b=e.target.closest('[data-teacher]');if(b)selectTeacher(b.dataset.teacher).catch(fail);
};
// Open a class from its pencil without switching the player, so editing never interrupts playback.
function editTeacherClass(id){
 const owner=library.teachers.find(t=>t.id===id);if(!owner)return;
 const selected=owner.tracks.some(song=>song.id===library.selectedTrack);
 manageClass({warmup:false,teacherId:id,songId:selected?library.selectedTrack:owner.tracks[0]?.id,focusWeek:selected?library.selectedWeek:0});
}
const playlistDialog = $('playlist-dialog');
let playlistEditTrigger;
function openPlaylist(){
 const warmup=isWarmup();
 $('warmup-library').classList.toggle('hidden',!warmup);
 $('lesson-library').classList.toggle('hidden',warmup);
 playlistDialog.setAttribute('aria-labelledby',warmup?'warmup-heading':'lesson-list-heading');
 playlistDialog.showModal();
 $('close-playlist').focus({preventScroll:true});
}
const openYouTubeImport=createYouTubeImport({
 doc:document,
 capture:()=>{
   if(homeOpen)return {kind:'download',nav:navigationId,label:''};
   if(!firstSourceResolved||restoring||isImporting||sourceSwitching){toast('수업이나 준비운동을 선택하고 음원 준비가 끝나면 열어 주세요.');return null;}
   return {destination:directAudioTarget(),nav:navigationId,label:isWarmup()?'준비운동 재생목록':teacher().name+' 선생님 곡 목록'};
 },
 current:({kind,destination,nav})=>{
   if(navigationId!==nav)return false;
   if(kind==='download')return homeOpen;
   return !homeOpen&&isWarmup()===destination.warmup&&
     (destination.warmup||teacher()?.id===destination.teacherId)&&destination.source===switching;
 },
 add:(file,{destination,sourceUrl,sourceCredit},canCommit)=>addPlayerAudio([file],destination,{sourceUrl,sourceCredit,canCommit,throwOnError:true})
});
$('empty-youtube-import').onclick=openYouTubeImport;
$('playlist-youtube-import').onclick=openYouTubeImport;
$('open-playlist').onclick=openPlaylist;
$('compact-warmup-manage').onclick=openPlaylist;
$('compact-warmup-list').onclick=event=>{
 const button=event.target.closest('[data-rail-track]');
 if(button)selectWarmup(button.dataset.railTrack).catch(fail);
};
if(typeof ResizeObserver==='function')new ResizeObserver(revealWarmupRow).observe($('compact-warmup-list'));
$('close-playlist').onclick=()=>playlistDialog.close();
playlistDialog.addEventListener('click',event=>{
 if(event.target!==playlistDialog)return;
 const rect=playlistDialog.getBoundingClientRect();
 if(event.clientX<rect.left||event.clientX>rect.right||event.clientY<rect.top||event.clientY>rect.bottom)playlistDialog.close();
});
playlistDialog.addEventListener('close',()=>{playlistEditTrigger=null;closeSongMenu();songMenuTarget=null;});
playlistDialog.addEventListener('scroll',()=>{if(songMenuTarget){closeSongMenu();songMenuTarget=null;}},true);
$('modal').addEventListener('close',()=>{
 if(!playlistDialog.open||!playlistEditTrigger)return;
 const trigger=playlistDialog.querySelector(playlistEditTrigger)||$('close-playlist');
 playlistEditTrigger=null;
 trigger.focus({preventScroll:true});
});
$('track-list').onclick=e=>{
 const menu=e.target.closest('[data-song-menu]');
 if(menu){openSongMenu(menu);return;}
 const button=e.target.closest('[data-track]');
 if(button){playlistDialog.close();selectTrack(button.dataset.track).catch(fail);}
};
function commitAttendance(input){
 const index=Number(input.dataset.weekAttendance??input.dataset.recordIndex),id=input.dataset.teacherId;
 const owner=library.teachers.find(t=>t.id===id);
 if(!owner||restoring)return;
 const attendance=parseWeekRecord({date:'',attendance:input.value,memo:''})?.attendance??null;
 input.value=attendance===null?'':String(attendance);
 if(input.value===input.dataset.savedAttendance)return;
 input.dataset.savedAttendance=input.value;
 void saveWeekAttendance(id,index,attendance).catch(fail);
}
async function saveWeekAttendance(id,index,attendance){
 if(!Number.isInteger(index)||index<0||index>3)throw new Error('참석 인원을 입력할 주차를 선택해 주세요.');
 const key=id+'/'+index, edit={attendance};
 pendingAttendance.set(key,edit);
 // Capture the teacher and week before navigation. Serialize with other library writes.
 const write=saveChain.catch(()=>{}).then(async()=>{
  const classProfile={id,weekRecordChanges:[{index,fields:{attendance}}]};
  const result=await commitMaterialImport(library,[],new Map(),{classProfile});
  const saved=result.library.teachers.find(t=>t.id===id);
  const current=library.teachers.find(t=>t.id===id);
  if(current && saved){
   const records=readWeekRecords(current);
   records[index]=saved.weekRecords?.[index]??null;
   if(records.some(Boolean))current.weekRecords=records;else delete current.weekRecords;
  }
 });
 saveChain=write;
 try{
  await write;
  if(pendingAttendance.get(key)===edit && !homeOpen && !isWarmup() && teacher().id===id){
   toast(attendance===null?`${index+1}주차 참석 인원을 지웠습니다.`:`${index+1}주차 참석 ${attendance}명을 저장했습니다.`);
  }
 }finally{
  if(pendingAttendance.get(key)===edit){
   pendingAttendance.delete(key);
   if(!homeOpen&&!isWarmup()&&teacher().id===id){renderWeeks();miniPlayer.sync();}
  }
 }
}
document.addEventListener('focusout',event=>{
 const input=event.target.closest?.('input[data-week-attendance], #empty-record-count');
 if(!input)return;
 try{commitAttendance(input);}
 catch(error){input.value=input.dataset.savedAttendance;toast(error.message,true);}
});
document.addEventListener('keydown',event=>{
 const input=event.target.closest?.('input[data-week-attendance], #empty-record-count');
 if(!input||event.isComposing||!['Enter','Escape'].includes(event.key))return;
 event.preventDefault();
 if(event.key==='Escape')input.value=input.dataset.savedAttendance;
 if(event.key==='Enter'){
  try{commitAttendance(input);}
  catch(error){toast(error.message,true);input.select();return;}
 }
 input.blur();
});
$('lesson-record-edit').onclick=()=>manageClass({tab:'weeks',focusWeek:library.selectedWeek,focusRecord:true});
$('lesson-record-week').onchange=event=>{
 if(homeOpen||isWarmup()||sourceSwitching||$('empty-upload-panel').hidden){
  event.target.value=String(library.selectedWeek);
  return;
 }
 selectLessonWeek(Number(event.target.value));
 renderWeeks();
 void persist();
};
$('week-grid').onclick=e=>{
 const edit=e.target.closest('[data-edit-week]');
 if(edit){editWeekRange(edit);return;}
 const button=e.target.closest('[data-week]');
 if(button)selectWeek(Number(button.dataset.week)).catch(fail);
};
async function saveManualCover(target,record){
 const song=track();
 if(homeOpen || !song || song.id!==target.id || coverSource?.id!==target.id || coverSource.blob!==target.blob ||
    restoring || isImporting)throw new Error('음원 연결이 끝나면 곡을 확인하고 다시 저장해 주세요.');
 const previous=song.manualCover;
 if(record)song.manualCover=record;else delete song.manualCover;
 if(!await persist()){
   if(song.manualCover===(record||undefined)){
     if(previous)song.manualCover=previous;else delete song.manualCover;
   }
   render();
   throw new Error('이 기기에 커버를 저장하지 못했어요. 저장 공간을 확인해 주세요.');
 }
 render();
}
function updateCoverReview(review){
 const dialog=$('cover-review');
 coverLinkEditor.sync(review);
 $('review-cover').disabled=!review;
 if(!review){if(dialog.open)dialog.close();return;}
 const {identity,credit,status,source,filename}=review;
 const manual=Boolean(review.manualCover);
 const shown=manual ? track() : identity;
 $('cover-query-heading').textContent=manual?'연결한 곡':'검색에 사용한 정보';
 $('cover-query-artist').textContent=shown?.artist||'미등록';
 $('cover-query-title').textContent=shown?.title||'미등록';
 $('cover-credit-artist').textContent=credit?.artist||'—';
 $('cover-credit-title').textContent=credit?.title||'—';
 $('credit-source').textContent=credit?.source||'음반 정보';
 for(const id of ['credit-source','cover-credit-artist','cover-credit-title'])$(id).hidden=manual;
 $('cover-review-filename').textContent=filename||'이름 없음';
 $('cover-review-search').disabled=status==='refreshing';
 $('cover-review-search').hidden=manual;
 let message;
 if(manual)message=status==='manual-missing'?'저장한 커버를 열 수 없어요. 이미지 링크를 다시 확인해 주세요.':new URL(review.manualCover.url).hostname+'에서 직접 연결한 커버입니다.';
 else if(status==='refreshing'||status==='searching')message='음반 목록에서 가수와 곡명을 확인하고 있어요.';
 else if(status==='offline')message=credit?'기기에 저장한 음반 정보입니다.':'인터넷에 연결하면 음반 정보와 대조할 수 있어요.';
 else if(status==='missing'&&credit)message='이전에 연결한 음반 정보입니다. 이번 검색에서 새 표지를 찾지 못했어요.';
 else if(credit)message=identity.artist?'가수와 곡명이 모두 일치합니다.':'곡명과 일치하는 음반입니다. 가수를 입력하면 두 항목을 함께 확인할 수 있어요.';
 else if(source==='file')message='음원에 포함된 표지입니다. 가수와 곡명을 확인할 온라인 음반 정보를 찾지 못했어요.';
 else if(source==='online')message='기기에 저장한 표지입니다. 다시 검색하면 가수와 곡명을 확인할 수 있어요.';
 else message='일치하는 표지를 찾지 못했어요. 검색에 사용한 가수와 곡명을 확인해 주세요.';
 $('cover-review-status').textContent=message;
}
async function refreshCurrentCover(){const message=await albumCover.refresh();if(message)toast(message);}
$('cover-review-search').onclick=refreshCurrentCover;
$('refresh-cover').onclick=()=>{if(track()?.manualCover)$('cover-review').showModal();else void refreshCurrentCover();};
$('review-cover').onclick=()=>$('cover-review').showModal();
$('cover-review-close').onclick=()=>$('cover-review').close();
$('cover-review-edit').onclick=()=>{$('cover-review').close();manageClass({tab:'song',songId:track()?.id});};
$('cover-review-replace').onclick=()=>{$('cover-review').close();chooseReplacement(track(),isWarmup(),isWarmup()?null:teacher()?.id);};
$('edit-week-stop').onclick=editWeekStop;
$('add-stop-marker').onclick=captureMarker;
bindMarkerGestures($('stop-marker-layer'),{
 context:markerContext,formatTime:stopClock,edit:editMarkerTime,menu:openMarkerMenu,
 move(target,value){
   const change=changeMarker(target,value);
   if(change.error)toast(change.error,true);
   else change.saved.then(saved=>{if(saved)toast(stopClock(value)+'로 마커를 옮겼습니다.');}).catch(fail);
 },
 remove:target=>deleteMarker(target).catch(fail)
});
$('delete-stop-marker').onclick=async()=>{
 const target=markerMenuTarget;
 if(await deleteMarker(target))($('stop-marker-layer').querySelector('button')||$('edit-week-stop')).focus({preventScroll:true});
};
document.addEventListener('pointerdown',e=>{if(markerMenuTarget && !$('stop-marker-menu').contains(e.target))closeMarkerMenu();});
// WebKit can send focusout with no next element before the menu button receives its click.
$('stop-marker-menu').onfocusout=e=>{if(e.relatedTarget&&!$('stop-marker-menu').contains(e.relatedTarget))closeMarkerMenu();};
$('stop-marker-menu').onkeydown=e=>{if(e.key==='Escape'){e.preventDefault();closeMarkerMenu(true);}};

async function togglePlayback(){
 if(practiceSelection){
   practiceSelection.resumeAfter=false;practiceSelection.queuedPlay=false;practiceSelection.manualStop=true;
   renderControls();return;
 }
 if(homePlayRequest && homePlayRequest.navigation!==navigationId)homePlayRequest=null;
 if(homePlayRequest){
   homePlayRequest=null;
   if(homeOpen)++navigationId;
   renderControls();return;
 }
 if(homeOpen){
   const song=track();
   if(!firstSourceResolved||restoring||isImporting)return;
   if(!song?.hasAudio){toast('먼저 수업곡이나 준비운동곡을 연결해 주세요.');return;}
   const request={week:library.selectedWeek,navigation:navigationId+1};
   homePlayRequest=request;
   syncAuxPlayback();
   try{
     if(isWarmup())await selectWarmup(song.id);
     else await selectTeacher(teacher().id,song.id);
     if(homePlayRequest!==request||navigationId!==request.navigation||homeOpen||track()!==song||
        (!isWarmup()&&library.selectedWeek!==request.week)||restoring||isImporting)return;
   }finally{if(homePlayRequest===request){homePlayRequest=null;renderControls();}}
 }
 if($('play').disabled)return;
 if(engine.queuedPlay){engine.cancelQueuedPlay();return;}
 if(engine.state==='playing'||engine.state==='starting'||engine.rateChanging||warmupQueue.busy||lessonResumeAt===switching)
   await stopPlayback();
 else await engine.play();
}
async function handlePlaybackSpace(){
 if(practiceUI.editorOpen())return;
 if(practiceSelection){
   if(practiceSelection.kind==='capture')practiceSelection.queuedPlay=!practiceSelection.queuedPlay;
   else {practiceSelection.resumeAfter=false;practiceSelection.manualStop=true;}
   renderControls();return;
 }
 if(!homeOpen&&!isWarmup()&&lessonPracticeMode()==='normal'&&engine.state==='playing'&&engine.isPlaying&&
    !engine.rateChanging&&!sourceSwitching&&!restoring&&!isImporting){
   const source=switching,navigation=navigationId;
   if(await recordLessonPracticeMarker())return;
   if(source!==switching||navigation!==navigationId||homeOpen)return;
 }
 await togglePlayback();
}
$('play').onclick=()=>togglePlayback().catch(fail);
bindPlaybackSpace(window,()=>{
 if(markerMenuTarget)closeMarkerMenu(true);
 void handlePlaybackSpace().catch(fail);
},()=>!helpIsOpen()&&!mixerIsOpen()&&!practiceUI.editorOpen()&&!document.activeElement?.closest('.week-time-inline'));
$('previous-track').onclick=()=>skipTrack(-1).catch(fail);
$('next-track').onclick=()=>skipTrack(1).catch(fail);
$('pause-playback').onclick=()=>{warmupQueue.cancel();engine.pause().catch(fail);};
async function seekToBoundary(end){
 const range=plannedRange(),request=switching,weekIndex=library.selectedWeek;
 if(!range.valid)return;
 warmupQueue.cancel();
 if(!await engine.pause()||request!==switching||weekIndex!==library.selectedWeek||homeOpen)return;
 await engine.preparePosition(end?range.end:range.start);
}
$('seek-start').onclick=()=>seekToBoundary(false).catch(fail);
$('seek-end').onclick=()=>seekToBoundary(true).catch(fail);
$('restart').onclick=async()=>{
 warmupQueue.cancel();
 if(deferredMarker){
   const source=switching,selected=library.selectedWeek;
   if(!await engine.pause()||source!==switching||selected!==library.selectedWeek)return;
   deferredMarker=false;applyLoop();renderWeekStop(lessonTrack(),library.selectedWeek);
 }
 engine.restart(week().start);
};
$('loop').onclick=()=>{
 if(!isWarmup()){
   void selectLessonPractice(lessonPracticeMode()==='free'?'normal':'free').catch(fail);
   return;
 }
 warmupQueue.cancel();
   library.settings.warmupRepeat=!repeatEnabled();
   if(library.settings.warmupRepeat){
     library.settings.warmupAutoNext=false;library.settings.warmupListRepeat=false;warmupQueue.invalidate();
   }
 applyLoop();renderWeeks();renderWarmups();renderControls();drawWaveform();persistRepeatChoice();prefetchWarmup();
};
let volumeFeedbackTimer;
function hideVolumeFeedback(){
 const readout=$('volume-key-feedback');
 clearTimeout(volumeFeedbackTimer);
 if(readout.hidePopover && readout.matches(':popover-open'))readout.hidePopover();
 readout.hidden=true;
}
function showVolumeFeedback(label,value){
 const title=label+' '+value+'%',detail=value===0?'음소거':value===100?'최대 음량':'';
 const dialog=document.querySelector('dialog[open]');
 ++shortcutRevision;
 if(!homeOpen && !dialog && !mixerIsOpen() && $('empty-upload-panel').hidden){
   const clock=$('shortcut-feedback').parentElement.getBoundingClientRect();
   if(clock.height && clock.bottom>0 && clock.top<window.innerHeight){
     hideVolumeFeedback();showShortcut(title,detail);return;
   }
 }
 showShortcut('');
 const readout=$('volume-key-feedback'),host=dialog||document.body;
 if(readout.parentElement!==host)host.append(readout);
 readout.textContent=detail?title+' · '+detail:title;
 readout.hidden=false;
 if(readout.showPopover && !readout.matches(':popover-open'))readout.showPopover();
 clearTimeout(volumeFeedbackTimer);
 volumeFeedbackTimer=setTimeout(hideVolumeFeedback,1500);
}
function setPlayerVolume(percent){
 const value=Math.max(0,Math.min(100,Math.round(percent))),previous=library.settings.volume;
 library.settings.volume=value/100;
 if(engine.volume!==library.settings.volume)engine.setVolume(library.settings.volume);
 $('volume').value=String(value);$('volume-label').textContent=value+'%';syncMainSlider($('volume'),value);renderFadeMonitor();
 miniPlayer.syncVolume();
 showVolumeFeedback('전체 음량',value);
 return previous!==library.settings.volume;
}
$('volume').oninput=e=>setPlayerVolume(Number(e.target.value));
$('volume').onchange=()=>persist();
$('volume-guide').onclick=event=>{
 event.currentTarget.focus({preventScroll:true});
 showModal('음량 조절 안내',`<dl class="volume-guide-list">
   <div><dt>교실과 방송 음악</dt><dd>Lesson Loop 전체 음량</dd></div>
   <div><dt>교실 음악만</dt><dd>파티박스 볼륨 노브</dd></div>
   <div><dt>방송 음악만</dt><dd>OBS 음악 페이더</dd></div>
 </dl>`);
};
function renderTrackVolume(){
 const song=track(),percent=getTrackVolumePercent(song);
 if(unsavedWaveVolume && unsavedWaveVolume!==song)saveWaveVolume();
 waveVolume.value=String(percent);
 syncMainSlider(waveVolume,percent);
 $('track-volume-badge').textContent=percent+'%';
 $('open-track-volume').classList.toggle('adjusted',percent!==100);
}
function setSongVolume(song,value){
 if(!Number.isInteger(value)||value<0||value>100||getTrackVolumePercent(song)===value)return false;
 song.volumePercent=value;
 if(activeTrackId===song.id)engine.setTrackVolume(value/100);
 if(track()===song){renderTrackVolume();drawWaveform();}
 return true;
}
function saveWaveVolume(){
 clearTimeout(keyVolumeTimer);keyVolumeTimer=null;
 const song=unsavedWaveVolume;
 unsavedWaveVolume=null;
 if(song && !restoring && allLibraryTracks(library).includes(song))void persist(song.id);
}
// Use exactly the same saved track gain and waveform scale as the physical track fader.
function shortcutVolumeSong(){
 const song=track();
 return firstSourceResolved && !homeOpen && !restoring && !isImporting && !sourceSwitching &&
   !waveTrim.active && !waveVolume.disabled && $('empty-upload-panel').hidden &&
   song && activeBlob && activeTrackId===song.id && engine.duration>0 ? song : null;
}
function adjustSongVolumeByKey(step,event){
 const song=shortcutVolumeSong();
 if(!song)return null;
 const value=Math.max(0,Math.min(100,getTrackVolumePercent(song)+step));
 if(setSongVolume(song,value)){
   unsavedWaveVolume=song;
   if(!event.repeat)saveWaveVolume();
   else{
     clearTimeout(keyVolumeTimer);
     keyVolumeTimer=setTimeout(saveWaveVolume,220);
   }
 }
 return value;
}
function finishSongVolumeKeys(){if(keyVolumeTimer!==null)saveWaveVolume();}
function adjustWaveVolume(){
 const song=track();
 if(!song||waveVolume.disabled||waveTrim.active || (waveVolumeDrag && waveVolumeDrag.song!==song)){
   renderTrackVolume();
   return;
 }
 if(setSongVolume(song,waveVolume.valueAsNumber))unsavedWaveVolume=song;
}
waveVolume.onpointerdown=event=>{
 if(event.isPrimary)waveVolumeDrag={id:event.pointerId,song:track()};
};
function finishWaveVolume(event){
 if(!waveVolumeDrag||event.pointerId!==waveVolumeDrag.id)return;
 saveWaveVolume();
 waveVolumeDrag=null;
}
// Normalize vertical keyboard controls on Chromium and WebKit, whose RTL range keys differ.
function bindVerticalVolumeKeys(input,step){
 input.addEventListener('keydown',event=>{
   // The player-level shortcut owns vertical arrows on either fader. If it is unavailable,
   // suppress the range default, which would otherwise move the focused master fader.
   if((input===$('volume')||input===waveVolume)&&volumeStep(event)){event.preventDefault();return;}
   if(event.altKey||event.ctrlKey||event.metaKey||event.shiftKey||input.disabled)return;
   const current=input.valueAsNumber;
   const next={ArrowUp:current+step,ArrowDown:current-step,Home:0,End:100}[event.key];
   if(next===undefined)return;
   event.preventDefault();event.stopPropagation();
   input.value=String(Math.max(0,Math.min(100,next)));
   input.dispatchEvent(new Event('input',{bubbles:true}));input.dispatchEvent(new Event('change',{bubbles:true}));
 });
}
bindVerticalVolumeKeys($('volume'),5);
bindVerticalVolumeKeys(waveVolume,1);
waveVolume.oninput=adjustWaveVolume;
waveVolume.onchange=()=>{adjustWaveVolume();saveWaveVolume();};
waveVolume.onblur=saveWaveVolume;
window.addEventListener('pointerup',finishWaveVolume);
window.addEventListener('pointercancel',finishWaveVolume);
window.addEventListener('blur',()=>{waveVolumeDrag=null;saveWaveVolume();});
window.addEventListener('pagehide',saveWaveVolume);
function showTrackVolume(){
 const song=track();
 if(!song||$('open-track-volume').disabled)return;
 const percent=getTrackVolumePercent(song);
 showModal('곡 음량',`
  <div class="track-volume-editor">
   <p class="track-volume-song" id="track-volume-song">${esc(song.title)}${song.artist?`<small>${esc(song.artist)}</small>`:''}</p>
   <div class="track-volume-setting-row">
    <input type="range" id="track-volume-setting" min="0" max="100" step="1" value="${percent}" aria-orientation="vertical" aria-valuetext="${percent}%" aria-describedby="track-volume-song" autofocus>
    <div class="track-volume-readout"><label for="track-volume-setting">이 곡의 음량</label><strong id="track-volume-value">${percent}%</strong><p class="modal-note">조절한 음량은 이 곡에 자동 저장됩니다.</p></div>
   </div>
   <div class="modal-actions"><button type="button" class="secondary-button" id="track-volume-reset">원래 음량 (100%)</button><button type="button" class="primary-button" id="track-volume-done">닫기</button></div>
  </div>`);
 const slider=$('track-volume-setting'),reset=$('track-volume-reset');
 bindVerticalVolumeKeys(slider,1);
 let dirty=false;
 function apply(){
   if(restoring||!allLibraryTracks(library).includes(song)){closeModal();return;}
   const value=slider.valueAsNumber;
   if(!Number.isInteger(value)||value<0||value>100)return;
   if(setSongVolume(song,value))dirty=true;
   slider.setAttribute('aria-valuetext',value+'%');
   $('track-volume-value').textContent=value+'%';
   reset.disabled=value===100;
 }
 function save(){
   if(!dirty)return;
   dirty=false;
   void persist(song.id);
 }
 reset.disabled=percent===100;
 slider.oninput=apply;
 slider.onchange=()=>{apply();save();};
 reset.onclick=()=>{slider.value='100';apply();save();};
 $('modal').addEventListener('close',save,{once:true});
 $('track-volume-done').onclick=closeModal;
}
$('open-track-volume').onclick=showTrackVolume;
function seekInPlayer(seconds){
 if(engine.state==='stopping'||engine.rateChanging||sourceSwitching||practiceSelection||warmupQueue.busy)return;
 const full=lessonPracticeActive()?plannedRange():effectivePlaybackRange(track(),'warmup',0,sourceDuration());
 if(!full.valid)return;
 const target=Math.max(full.start,Math.min(full.end-.001,seconds)),stopAt=currentLessonStop();
 // Let a paused editor position the playhead anywhere in the file, then arm the
 // cutoff again. Play reanchors if its starting position is outside that range.
 const freeSeek=!engine.isPlaying && engine.state!=='starting' && stopAt!==null && (target>=stopAt||target<week().start);
 if(freeSeek)engine.clearPlaybackRange();
 engine.seek(target);
 if(freeSeek)applyLoop();
 updateTime();
}
$('seek').onpointerdown=event=>{if(event.isPrimary)seekPointer=event.pointerId;};
function finishSeek(event){
 if(event.pointerId===seekPointer){seekPointer=null;updateTime();}
}
window.addEventListener('pointerup',finishSeek,true);
window.addEventListener('pointercancel',finishSeek,true);
window.addEventListener('blur',()=>{seekPointer=null;});
$('seek').oninput=e=>seekInPlayer(Number(e.target.value));
async function selectRate(rate,shortcutFocus=null){
 const choice=++rateChoice,source=switching,selectedEngine=engine,revision=++shortcutRevision;
 const pendingWeek=weekSelection?.completion,pendingPractice=practiceSelection?.completion,pendingStop=selectedEngine.stopCompletion;
 const current=()=>choice===rateChoice && source===switching && engine===selectedEngine && !homeOpen;
 if(engine.rateChanging||engine.playbackRate!==rate)
   showShortcut(rate+'배속',pendingWeek?'주차 이동 후':pendingPractice?'연습 구간 이동 후':pendingStop||engine.segmentEnding?'페이드 종료 후':'재생 속도',true);
 library.settings.rate=rate;renderControls();
 let applied=false;
 try{
   if(pendingWeek)await pendingWeek;
   if(pendingPractice)await pendingPractice;
   if(pendingStop)await pendingStop;
   if(!current())return;
   applied=await selectedEngine.changeRate(rate);
 }catch(error){if(current())fail(error);}
 if(!current())return;
 library.settings.rate=selectedEngine.playbackRate;renderControls();void persist();
 if(shortcutFocus?.isConnected && document.activeElement===document.body && shortcutFocus.matches(':enabled'))
   shortcutFocus.focus({preventScroll:true});
 if(revision===shortcutRevision){
   if(applied)showShortcut(library.settings.rate+'배속',library.settings.rate===1?'원래 속도':'느린 연습');
   else showShortcut('');
 }
}
for(const button of document.querySelectorAll('[data-rate]')){
 button.onclick=()=>selectRate(Number(button.dataset.rate)).catch(fail);
}
$('connect-audio').onclick=()=>chooseAudio(isWarmup()?(track()?'warmup-connect':'warmup'):(track()?'connect':'add'));
$('player-empty-drop').onclick=()=>{
 if(isImporting||restoring){$('player-file-status').textContent='진행 중인 작업이 끝나면 음원을 추가해 주세요.';return;}
 emptyFileTarget=directAudioTarget();
 $('player-file-status').textContent='';
 const input=$('player-audio-file');input.value='';input.click();
};
$('empty-test-track').onclick=async()=>{
 const status=$('player-file-status');
 if(isImporting||restoring||testTrackPending){status.textContent='진행 중인 작업이 끝나면 음원을 추가해 주세요.';return;}
 // Reopen an earlier test track instead of adding another copy.
 const pool=isWarmup()?library.warmupTracks:teacher()?.tracks||[];
 const existing=pool.find(song=>song.hasAudio&&TEST_TRACK_FILE_NAMES.includes(song.fileName));
 if(existing){await (isWarmup()?selectWarmup(existing.id):selectTrack(existing.id)).catch(fail);return;}
 // Add it as its own song, so a named empty slot keeps waiting for its real class audio.
 const target={...directAudioTarget(),trackId:null};
 testTrackPending=true;renderEmptyPlayer();
 status.textContent='테스트 음원을 불러오고 있습니다…';
 try{
   const {file,weeks}=await loadTestTrack();
   await addPlayerAudio([file],target,{weeks,builtInPractice:true});
 }catch(error){fail(error);}
 finally{testTrackPending=false;renderEmptyPlayer();}
};
$('player-audio-file').onchange=event=>{
 const files=Array.from(event.target.files);event.target.value='';
 if(files.length)void addPlayerAudio(files,emptyFileTarget||directAudioTarget());
 emptyFileTarget=null;
};
$('add-track').onclick=()=>chooseAudio('add');
$('add-warmup').onclick=()=>chooseAudio('warmup');
$('warmup-nav').onclick=()=>selectWarmup(library.selectedWarmupTrack).catch(fail);
function returnToLesson(){
 const target=returnTeacher();
 if(target){selectTeacher(target.id).catch(fail);return;}
 const groups=groupClassesByDay(library.teachers);
 const row=t=>`<button type="button" class="teacher-button" data-choose-lesson="${esc(t.id)}"><span class="teacher-info"><strong>${esc(t.name)} 선생님</strong><small>${esc(t.schedule||'수업 시간 미설정')}</small></span>${icon('chevron')}</button>`;
 showModal('수업 선택',`<div id="return-lesson-list">${groups.map(g=>`<section><h3 class="class-day-label">${esc(g.label)}</h3>${g.teachers.map(row).join('')}</section>`).join('')}</div>`);
 $('return-lesson-list').onclick=event=>{
   const button=event.target.closest('[data-choose-lesson]');
   if(button){closeModal();selectTeacher(button.dataset.chooseLesson).catch(fail);}
 };
}
$('compact-return-lesson').onclick=$('back-to-class').onclick=returnToLesson;
$('warmup-list').onclick=e=>{
 const button=e.target.closest('button');
 if(!button)return;
 const data=button.dataset;
 if(data.moveWarmup){
  moveWarmup(data.moveWarmup,Number(data.direction));
  const moved=playlistDialog.querySelector(`[data-move-warmup="${CSS.escape(data.moveWarmup)}"][data-direction="${data.direction}"]`);
  (moved && !moved.disabled ? moved : playlistDialog.querySelector(`[data-warmup="${CSS.escape(data.moveWarmup)}"]`))?.focus({preventScroll:true});
 }else if(data.songMenu){
  openSongMenu(button);
 }else if(data.trimWarmup){
  playlistEditTrigger=`[data-trim-warmup="${CSS.escape(data.trimWarmup)}"]`;
  editPlayRange(library.warmupTracks.find(s=>s.id===data.trimWarmup));
 }else if(data.warmup){
  playlistDialog.close();selectWarmup(data.warmup).catch(fail);
 }
};
$('warmup-auto-next').onclick=()=>{warmupQueue.cancel();warmupQueue.invalidate();library.settings.warmupAutoNext=!library.settings.warmupAutoNext;library.settings.warmupRepeat=false;if(!library.settings.warmupAutoNext)library.settings.warmupListRepeat=false;applyLoop();renderWeeks();renderWarmups();renderControls();persistRepeatChoice();prefetchWarmup();};
$('warmup-list-repeat').onclick=()=>{warmupQueue.cancel();warmupQueue.invalidate();library.settings.warmupListRepeat=!library.settings.warmupListRepeat;if(library.settings.warmupListRepeat){library.settings.warmupAutoNext=true;library.settings.warmupRepeat=false;}applyLoop();renderWeeks();renderWarmups();renderControls();persistRepeatChoice();prefetchWarmup();};
$('audio-input').onchange=e=>importAudio(e.target.files).catch(fail);
$('backup-input').onchange=e=>{if(e.target.files[0])importBackup(e.target.files[0]);};
$('edit-teacher').onclick=()=>manageClass();$('add-teacher').onclick=()=>manageClass({creating:true,warmup:false});
$('open-settings').onclick=showSettings;$('fade-shortcut').onclick=showSettings;
$('aux-standby-toggle').onclick=async()=>{
 const enable=!auxStandby.enabled;
 auxPreference=enable;
 try{localStorage.setItem(auxPreferenceKey,String(enable));auxPreferenceSaved=true;}
 catch{auxPreferenceSaved=false;}
 await setAuxStandbyEnabled(enable);
 if(auxStandby.enabled===enable){
   const message=enable?$('aux-standby-toggle').title:'스피커 켜짐 유지를 껐습니다.';
   toast(auxPreferenceSaved?message:message+' 선택을 저장하지 못해 이 창에만 적용됩니다.',!auxPreferenceSaved);
 }
};
restoreAuxPreference();
$('open-help').onclick=()=>requestAnimationFrame(showGuidedHelp);$('close-modal').onclick=closeModal;
$('modal').onclick=e=>{if(e.target===$('modal')){const r=$('modal').getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)closeModal();}};
if(window.ResizeObserver){
 new ResizeObserver(()=>{if(!homeOpen)drawWaveform();}).observe($('waveform-wrap'));
}else window.addEventListener('resize',drawWaveform);
bindLessonShortcuts(window,{
 available:event=>!(event.key==='Tab'&&desktopTools.isOpen())&&!mixerIsOpen()&&!homeOpen&&!restoring&&!isImporting&&!sourceSwitching&&!practiceSelection&&!waveTrim.active&&!markerMenuTarget&&!event.target?.closest?.('.week-time-inline, [data-practice-end]')&&
   $('empty-upload-panel').hidden&&!document.querySelector('dialog[open]')&&(!isWarmup()||!/^[1-4]$/.test(event.key)),
 // Let focused ranges and other editors keep their own navigation, except the two channel faders.
 volumeAvailable:event=>{
   if(!shortcutVolumeSong()||helpIsOpen()||practiceUI.editorOpen()||markerMenuTarget)return false;
   const editor='.week-time-inline, #modal:has(.track-volume-editor), [role="slider"], [role="spinbutton"], [role="listbox"], [role="combobox"], [data-trim-boundary], input[type="range"]:not(#seek):not(#volume):not(#wave-track-volume), input[type="radio"]';
   return !event.target?.closest?.(editor)&&!document.activeElement?.closest?.(editor);
 },
 volumeTarget:()=>activeTrackId,finishVolume:finishSongVolumeKeys,
 selectWeek:index=>selectWeek(index).catch(fail),
 adjustVolume:(step,event)=>{const value=adjustSongVolumeByKey(step,event);if(value!==null)showVolumeFeedback('곡 음량',value);},
 toggleRate:()=>selectRate(library.settings.rate===1?.8:1,document.activeElement).catch(fail)
});
window.addEventListener('keydown',e=>{
 if(waveTrim.active||practiceSelection||mixerIsOpen()||e.target?.closest?.('.week-time-inline, [data-practice-end]'))return;
 if(homeOpen||document.querySelector('dialog[open]')||!$('empty-upload-panel').hidden||markerMenuTarget||e.ctrlKey||e.metaKey||e.altKey||e.isComposing||document.activeElement?.isContentEditable)return;
 const focus=document.activeElement;
 if((e.code==='KeyM'||e.key.toLowerCase()==='m') && (!/INPUT|TEXTAREA|SELECT/.test(focus?.tagName)||focus===$('seek'))){
   if(!isWarmup()&&!e.repeat){e.preventDefault();captureMarker();}return;
 }
 if(/INPUT|TEXTAREA|SELECT/.test(focus?.tagName))return;
 if(e.key.toLowerCase()==='r'){e.preventDefault();if(!$('restart').disabled)$('restart').click();}
 else if(e.key.toLowerCase()==='l'){$('loop').click();}
 else if(e.key.toLowerCase()==='s'){const rate=library.settings.rate===1?.8:1;document.querySelector(`[data-rate="${rate}"]`).click();}
 else if(e.key==='ArrowLeft'||e.key==='ArrowRight'){e.preventDefault();seekInPlayer(engine.currentTime+(e.key==='ArrowLeft'?-5:5));}
});
let materialsSession;
async function storeMaterials(rows,media,options){
 // A commit can replace track objects, including unrelated songs, with a fresh library snapshot.
 let finishSave;
 materialSave=new Promise(resolve=>{finishSave=resolve;});
 restoring=true;
 try{
   await saveChain.catch(()=>{});
   const replacedAudio=new Set(allLibraryTracks(library).filter(s=>s.hasAudio).map(s=>s.id));
   const result=await commitMaterialImport(library,rows,media,options);
   const selection={playbackMode:library.playbackMode,selectedTeacher:library.selectedTeacher,selectedTrack:library.selectedTrack,
     selectedWarmupTrack:library.selectedWarmupTrack || result.library.selectedWarmupTrack,selectedWeek:library.selectedWeek};
   library=Object.assign(result.library,selection,{settings:library.settings});
   for(const {id} of result.audio){
     if(replacedAudio.has(id))warmupQueue.invalidate(id);
     audioRevisions.set(id,(audioRevisions.get(id)||0)+1);
     discardWaveformJob(id);
   }
   return result;
 }finally{restoring=false;materialSave=null;finishSave();}
}
async function applyMaterials(rows){
 if(isImporting || restoring) throw new Error('진행 중인 음원 작업이 끝나면 다시 적용해 주세요.');
 isImporting=true;
 try{
   const media=new Map();
   for(const {file} of rows) if(file && !media.has(file)) media.set(file,await inspectImportFile(file));
   const {touched}=await storeMaterials(rows,media);
   if(touched.has(track()?.id)){warmupQueue.cancel();await loadCurrent({resetRate:false});}
   else {render();if(isWarmup())prefetchWarmup();}
   toast('선택한 곡에 저장했습니다.');
   return library;
 }finally{isImporting=false;renderQueueControls();miniPlayer.sync();}
}
function showMaterials(files=[]){
 if(isImporting || restoring){toast('진행 중인 음원 작업이 끝나면 자료를 추가해 주세요.');return;}
 if($('modal').open && materialsSession){materialsSession.addFiles(files);return;}
 if($('modal').open) return;
 materialsSession=openMaterialImport({files,library,showModal,closeModal,onApply:applyMaterials});
}
$('modal').addEventListener('close',()=>{materialsSession=null;});
function destinationElement(event){
 return event.target instanceof Element?event.target.closest('[data-drop-teacher],[data-teacher],#warmup-nav'):null;
}
function dropDestination(event){
 const element=destinationElement(event);
 if(!element)return homeOpen?null:directAudioTarget();
 const base=directAudioTarget();
 if(element.id==='warmup-nav')return {...base,home:homeOpen,warmup:true,teacherId:null,trackId:null};
 const teacherId=element.dataset.dropTeacher||element.dataset.teacher,owner=library.teachers.find(t=>t.id===teacherId);
 if(!owner)return null;
 const target=event.target.closest('[data-home-song]')?.dataset.homeSong ||
   (owner.id===library.selectedTeacher?library.selectedTrack:null)||owner.tracks[0]?.id;
 return {...base,home:homeOpen,teacherId,trackId:target,warmup:false};
}
function clearDropIndicators(){
 $('player-card').classList.remove('drop-target');playlistDialog.classList.remove('drop-target');
 document.querySelectorAll('[data-drop-teacher].drop-target,[data-teacher].drop-target,#warmup-nav.drop-target').forEach(el=>el.classList.remove('drop-target'));
 $('empty-upload-panel').dataset.dragging='false';
}
const isFileDrag=event=>Array.from(event.dataTransfer?.types || []).includes('Files')||Boolean(event.dataTransfer?.files?.length);
const overEmptyStage=event=>!$('empty-upload-panel').hidden&&event.target instanceof Node&&$('player-card').contains(event.target);
let dragCount=0;
window.addEventListener('dragenter',event=>{
 if(!isFileDrag(event) || $('modal').open || $('class-manager').open)return;
 event.preventDefault();dragCount++;
 if(playlistDialog.open){playlistDialog.classList.add('drop-target');return;}
 const explicit=destinationElement(event);
 if(explicit){clearDropIndicators();explicit.classList.add('drop-target');return;}
 if(homeOpen){clearDropIndicators();return;}
 if(overEmptyStage(event))$('empty-upload-panel').dataset.dragging='true';
 else if($('empty-upload-panel').hidden)$('player-card').classList.add('drop-target');
});
window.addEventListener('dragover',event=>{if(isFileDrag(event))event.preventDefault();});
window.addEventListener('dragleave',event=>{
 if(!(event.relatedTarget instanceof Node)||!$('player-card').contains(event.relatedTarget))$('empty-upload-panel').dataset.dragging='false';
 const explicit=destinationElement(event);
 if(explicit&&(!(event.relatedTarget instanceof Node)||!explicit.contains(event.relatedTarget)))explicit.classList.remove('drop-target');
 if(--dragCount<=0){dragCount=0;clearDropIndicators();}
});
window.addEventListener('drop',event=>{
 if(!isFileDrag(event))return;
 event.preventDefault();dragCount=0;clearDropIndicators();
 if($('modal').open||$('class-manager').open)return;
 const files=Array.from(event.dataTransfer.files);
 if(!files.length)return;
 if(files.every(isAudioFile)){
   const target=dropDestination(event);
   if(target)void addPlayerAudio(files,target);
   else toast('음원을 넣을 선생님 카드나 준비운동곡 버튼에 놓아 주세요.');
 }else showMaterials(files);
});
window.addEventListener('beforeunload',()=>{viewMotion.cancel();modeMotion.cancel();classHome.reset();albumCover.clear();warmupQueue.cancel();warmupQueue.invalidate();trimAnalysisAbort?.abort();engine.dispose();});
async function init(){
 try{const stored=await readLibrary(repairFilenameTitles);if(stored?.version===1&&stored.teachers?.length)library=stored;else await saveLibrary(library);}
 catch(error){persistenceOK=false;fail(error);}
 const priorWarmups=library.warmupTracks?.length||0;
 library=prepareLibrary(library);
 await restorePendingRepeat();
 if(priorWarmups>library.warmupTracks.length)await persist();
 library.selectedTeacher=teacher().id;library.selectedTrack=lessonTrack()?.id||null;library.selectedWeek=Math.max(0,Math.min(3,library.selectedWeek||0));
 firstSourceResolved=true;$('warmup-nav').disabled=false;applySettings();render();
 void activateAuxIfNeeded(false);
 if(!persistenceOK)showSaveWarning('저장소에 연결할 수 없습니다. 설정 · 백업에서 현재 수업을 백업해 주세요.');
}
init().catch(fail);

window.lessonLoopPrepareUpdate=async()=>{warmupQueue.cancel();if(!activeBlob||!engine.duration)return true;return engine.stop(week().start);};
