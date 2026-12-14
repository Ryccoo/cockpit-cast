#ifndef RUNNER_CRASH_HANDLER_H_
#define RUNNER_CRASH_HANDLER_H_

// Records native crashes (in the Flutter engine, a graphics driver or a plugin), which end the app
// without a line in its log. Writes crash-<time>-<pid>.dmp (a small minidump) and crash-<time>-<pid>.txt
// (exception code and module) into %LOCALAPPDATA%\CockpitCast\logs. The app's next start logs the
// crash (AppLog.init), and Settings > Logs > Save logs to desktop includes both files.
void InstallCrashHandler();

#endif  // RUNNER_CRASH_HANDLER_H_
