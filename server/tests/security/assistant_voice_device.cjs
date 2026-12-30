/* Generated microphone frames and controllable playback for local Edge checks.
 * Passed as a function to Playwright. Never requests a physical microphone. */
'use strict';
module.exports = ()=>{
  window.__phHoldMicrophone=false;window.__phResolveMicrophone=null;window.__phGetUserMediaCalls=0;window.__phTracksStopped=0;window.__phAudioProcessors=[];window.__phVoicePlayers=[];
  const media=navigator.mediaDevices||{};try{Object.defineProperty(navigator,'mediaDevices',{configurable:true,value:media});}catch{}
  window.__phVoiceTracks=[];
  Object.defineProperty(media,'getUserMedia',{configurable:true,value:async()=>{
    window.__phGetUserMediaCalls++;
    if(window.__phHoldMicrophone)await new Promise(resolve=>{window.__phResolveMicrophone=resolve;});
    const track=Object.assign(new EventTarget(),{kind:'audio',readyState:window.__phNextMicEnded?'ended':'live',
      muted:!!window.__phNextMicMuted,
      setMuted(value){this.muted=value;this.dispatchEvent(new Event(value?'mute':'unmute'));},
      stop(){this.readyState='ended';window.__phTracksStopped++;}});
    window.__phNextMicEnded=false;window.__phNextMicMuted=false;
    window.__phVoiceTracks.push(track);
    return {getTracks:()=>[track],getAudioTracks:()=>[track]};
  }});
  class SyntheticAudioContext{constructor(){this.sampleRate=16000;this.destination={};this.processor=null;}createMediaStreamSource(){return {connect(){},disconnect(){}};}createScriptProcessor(){const processor={onaudioprocess:null,connect(){},disconnect(){}};this.processor=processor;window.__phAudioProcessors.push(processor);return processor;}async resume(){}async close(){}}
  Object.defineProperty(window,'AudioContext',{configurable:true,value:SyntheticAudioContext});
  window.__phPlayFails=false;Object.defineProperty(HTMLMediaElement.prototype,'play',{configurable:true,value:function(){if(window.__phPlayFails){window.__phPlayFails=false;return Promise.reject(new Error('Synthetic autoplay blocked'));}this.__playing=true;return Promise.resolve();}});
  const originalPause=HTMLMediaElement.prototype.pause;
  Object.defineProperty(HTMLMediaElement.prototype,'pause',{configurable:true,value:function(){this.__playing=false;return originalPause.call(this);}});
  Object.defineProperty(HTMLMediaElement.prototype,'paused',{configurable:true,get(){return !this.__playing;}});
  const OriginalAudio=window.Audio;window.Audio=function(...args){const player=new OriginalAudio(...args);window.__phVoicePlayers.push(player);return player;};
  window.__phFeed=(value,count)=>{const processor=window.__phAudioProcessors.at(-1);if(!processor?.onaudioprocess)return false;const data=new Float32Array(count);data.fill(value);processor.onaudioprocess({inputBuffer:{getChannelData:()=>data}});return true;};
};
