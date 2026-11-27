// Shrinks photos before upload; phone cameras make files too large to send.
(function () {
  const MAX_SIDE = 2000;
  const SMALL_ENOUGH = 1.5 * 1024 * 1024;
  const MAX_FILE = 40 * 1024 * 1024;

  const readAsBase64 = file => new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result.split(',')[1]); // strip data URL prefix
    reader.onerror = () => reject(new Error('Could not read that file.'));
    reader.readAsDataURL(file);
  });

  // Resolves to { imageData, mediaType } ready to send to the server
  async function prepareImage(file) {
    if (file.size > MAX_FILE) throw new Error('That picture is too large.');
    const url = URL.createObjectURL(file);
    try {
      const image = new Image();
      image.src = url;
      await image.decode().catch(() => { throw new Error('That picture format is not supported.'); });
      const scale = Math.min(1, MAX_SIDE / Math.max(image.naturalWidth, image.naturalHeight));

      // Small pictures go as they are, and so do GIFs, which may be animated
      if ((scale === 1 && file.size <= SMALL_ENOUGH) || (file.type === 'image/gif' && file.size <= 5 * 1024 * 1024)) {
        return { imageData: await readAsBase64(file), mediaType: file.type };
      }

      const canvas = document.createElement('canvas');
      canvas.width = Math.round(image.naturalWidth * scale);
      canvas.height = Math.round(image.naturalHeight * scale);
      const context = canvas.getContext('2d');
      context.fillStyle = '#fff'; // JPEG has no transparency
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.imageSmoothingQuality = 'high';
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      return { imageData: canvas.toDataURL('image/jpeg', 0.85).split(',')[1], mediaType: 'image/jpeg' };
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  window.prepareImage = prepareImage;
})();
