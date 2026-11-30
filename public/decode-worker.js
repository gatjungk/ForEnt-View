

self.onmessage = async ({data: job}) => {
  try {
    const response = await fetch(job.url);
    if (!response.ok) throw new Error(`Map request failed (${response.status})`);
    let buffer = await response.arrayBuffer();


    const head = new Uint8Array(buffer, 0, Math.min(2, buffer.byteLength));
    if (head[0] === 31 && head[1] === 139) {
      if (typeof DecompressionStream === 'undefined') throw new Error('This browser does not support compressed map tiles. Please use a current browser.');
      buffer = await new Response(new Blob([buffer]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
    }
    let positions;
    if (job.kind === 'preview') {
      if (buffer.byteLength !== job.count * 12) throw new Error('Invalid preview length');
      positions = new Float32Array(buffer);
      for (let i=0; i<positions.length; i++) positions[i] -= job.center[i%3];
    } else {
      if (buffer.byteLength !== job.count * 6) throw new Error('Invalid map tile length');
      const quantized = new Uint16Array(buffer);
      let kept=0;
      const maxHeight=job.maxHeight??Infinity;
      for(let i=0;i<job.count;i++)if(quantized[2*job.count+i]*.001+job.origin[2]<=maxHeight)kept++;
      positions=new Float32Array(kept*3);
      let out=0;
      for(let i=0;i<job.count;i++){
        if(quantized[2*job.count+i]*.001+job.origin[2]>maxHeight)continue;
        for(let axis=0;axis<3;axis++)positions[out++]=quantized[axis*job.count+i]*.001+job.origin[axis]-job.center[axis];
      }

    }
    self.postMessage({id:job.id, positions:positions.buffer}, [positions.buffer]);
  } catch(error) { self.postMessage({id:job.id, error:error.message}); }
};
