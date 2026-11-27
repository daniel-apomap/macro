export default {
  title: 'Folder files',
  pickFolder: 'Select a workspace folder to upload or download files.',
  loading: 'Loading files…',
  loadError: 'Could not load files. Check your folder access or try again.',
  retry: 'Retry',
  disabled: 'File storage is not configured for this workspace.',
  downloadOnly:
    'Files follow folder access. Macro does not preview or scan them.',
  chooseFile: 'Choose a file',
  upload: 'Upload file',
  uploading: 'Uploading…',
  uploaded: 'File uploaded.',
  tooLarge: 'Choose a file no larger than {{limit}} MiB.',
  uploadError:
    'Could not upload the file. Check your folder access and filename, then try again.',
  empty: 'No files in this folder.',
  size: { one: '{{count}} byte', other: '{{count}} bytes' },
  download: 'Download',
  downloadName: 'Download {{name}}',
  more: 'More files',
} as const;
