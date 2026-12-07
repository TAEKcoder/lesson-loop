// Only decoded artwork is sampled. Themes live on the document, never in the audio pipeline.
const sampleSize = 40;
const tokenNames = ['bg','rail','panel','surface','hover','selected','border','text','muted',
  'accent','on-accent','wave-base','wave-active','wave-selected'];

function hueOf(red, green, blue, high, chroma) {
  let sector;
  if (high === red) sector = (green-blue)/chroma;
  else if (high === green) sector = (blue-red)/chroma+2;
  else sector = (red-green)/chroma+4;
  return (sector*60+360)%360;
}

function representativeColor(pixels) {
  const bins = Array.from({length:24},()=>({weight:0,chroma:0}));
  let opacity=0, brightness=0, colorWeight=0;
  for (let i=0; i<pixels.length; i+=4) {
    const alpha=pixels[i+3]/255;
    if (alpha<.1) continue;
    const red=pixels[i], green=pixels[i+1], blue=pixels[i+2];
    const high=Math.max(red,green,blue), low=Math.min(red,green,blue), chroma=high-low;
    opacity+=alpha;
    brightness+=alpha*(.2126*red+.7152*green+.0722*blue)/255;
    if (high<23 || low>239 || chroma<16) continue;
    // Adjacent bins share each sample to keep shades on either side of red (0°) together.
    const position=hueOf(red,green,blue,high,chroma)/15;
    const first=Math.floor(position), fraction=position-first;
    const weight=alpha*Math.sqrt(chroma/255);
    colorWeight+=weight;
    for (const [index, share] of [[first,1-fraction],[(first+1)%24,fraction]]) {
      bins[index].weight+=weight*share;
      bins[index].chroma+=weight*share*chroma/255;
    }
  }
  if (!opacity) return null;
  const lightness=brightness/opacity;
  if (colorWeight < opacity*.012) return {hue:0,strength:0,lightness};
  let best=0, bestScore=-1;
  for (let i=0;i<bins.length;i++) {
    const score=bins[i].weight+.53*(bins[(i+23)%24].weight+bins[(i+1)%24].weight);
    if (score>bestScore) { best=i; bestScore=score; }
  }
  const previous=bins[(best+23)%24], center=bins[best], next=bins[(best+1)%24];
  const neighbors=previous.weight+center.weight+next.weight;
  const hue=(best*15+(next.weight-previous.weight)*15/neighbors+360)%360;
  const saturation=(previous.chroma+center.chroma+next.chroma)/neighbors;
  return {hue,strength:Math.min(1,.31+.75*Math.sqrt(saturation)),lightness};
}

function rgb(hue, saturation, lightness) {
  const amplitude=saturation*Math.min(lightness,1-lightness);
  return [0,8,4].map(offset=>{
    const k=(offset+hue/30)%12;
    return Math.round(255*(lightness-amplitude*Math.max(-1,Math.min(k-3,9-k,1))));
  });
}

function luminance(color) {
  const [red,green,blue]=color.map(value=>{
    const channel=value/255;
    return channel<=.04045 ? channel/12.92 : ((channel+.055)/1.055)**2.4;
  });
  return .2126*red+.7152*green+.0722*blue;
}

function paletteFor({hue,strength,lightness}) {
  const tint=(saturation,light)=>rgb(hue,saturation*strength,light);
  const neutralLift=(lightness-.5)*(1-strength)*.025;
  const colors={
    bg:tint(.32,.083+neutralLift), rail:tint(.31,.115+neutralLift), panel:tint(.29,.145+neutralLift),
    surface:tint(.29,.18+neutralLift), hover:tint(.31,.212+neutralLift), selected:tint(.46,.238+neutralLift)
  };
  const brightest=Math.max(...Object.values(colors).map(luminance));
  function foreground(saturation,light,ratio) {
    let color=tint(saturation,light);
    while ((luminance(color)+.05)/(brightest+.05)<ratio && light<1) {
      light=Math.min(1,light+.018);
      color=tint(saturation,light);
    }
    return color;
  }
  colors.border=foreground(.26,.46,3);
  colors.text=foreground(.22,.965,7);
  colors.muted=foreground(.20,.78,4.75);
  colors.accent=foreground(.79,.705+lightness*.04,4.8);
  colors['on-accent']=tint(.22,.041);
  // Keep dark icons on the primary button distinct even on deep blue or violet sleeves.
  if ((luminance(colors.accent)+.05)/(luminance(colors['on-accent'])+.05)<7) {
    colors.accent=foreground(.79,.80,4.8);
  }
  colors['wave-base']=foreground(.33,.50,3);
  colors['wave-active']=foreground(.67,.86,6);
  colors['wave-selected']=colors.accent;
  return colors;
}

export function resetAlbumPalette(target=document.documentElement) {
  target.removeAttribute('data-album-palette');
  for (const name of tokenNames) target.style.removeProperty('--album-'+name);
}

export function applyAlbumPalette(image,target=document.documentElement) {
  try {
    if (image?.naturalWidth && image.naturalHeight) {
      const canvas=target.ownerDocument.createElement('canvas');
      canvas.width=canvas.height=sampleSize;
      const context=canvas.getContext('2d',{willReadFrequently:true});
      context.drawImage(image,0,0,sampleSize,sampleSize);
      const representative=representativeColor(context.getImageData(0,0,sampleSize,sampleSize).data);
      if (representative) {
        const palette=paletteFor(representative);
        for (const [name,color] of Object.entries(palette)) {
          const hex=color.map(value=>value.toString(16).padStart(2,'0')).join('');
          target.style.setProperty('--album-'+name,'#'+hex);
        }
        target.setAttribute('data-album-palette','');
        return true;
      }
    }
  } catch { /* Unreadable or unavailable artwork uses the player's chosen theme. */ }
  resetAlbumPalette(target);
  return false;
}
