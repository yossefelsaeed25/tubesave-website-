document.addEventListener('DOMContentLoaded', () => {
  const input = document.getElementById('video-url');
  const button = document.getElementById('download-btn');
  const statusBox = document.getElementById('download-status');

  function setStatus(message, type = '') {
    statusBox.textContent = message;
    statusBox.className = 'status';
    if (type) {
      statusBox.classList.add(type);
    }
  }

  async function downloadVideo() {
    const url = input.value.trim();

    if (!url) {
      setStatus('Please enter a video URL first.', 'error');
      input.focus();
      return;
    }

    try {
      const parsed = new URL(url);
      if (!['http:', 'https:'].includes(parsed.protocol)) {
        throw new Error('Only http and https links are supported.');
      }
    } catch (error) {
      setStatus('That is not a valid URL. Please paste a working video link.', 'error');
      return;
    }

    button.disabled = true;
    button.textContent = 'Downloading...';
    setStatus('Preparing the file and saving it to your Desktop...', '');

    try {
      const response = await fetch(`/api/download?url=${encodeURIComponent(url)}`);
      const data = await response.json();

      if (!response.ok || !data.success) {
        throw new Error(data.message || 'The download failed.');
      }

      setStatus(data.message || 'Download complete.', 'success');
      input.value = '';
    } catch (error) {
      setStatus(error.message || 'Something went wrong while downloading. Please try another URL.', 'error');
    } finally {
      button.disabled = false;
      button.textContent = 'Download';
    }
  }

  button.addEventListener('click', downloadVideo);

  input.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      downloadVideo();
    }
  });
});
