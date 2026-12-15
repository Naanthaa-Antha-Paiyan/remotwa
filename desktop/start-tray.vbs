' Starts the remotwa tray app: no console window, no settings window (tray icon only). Shows a small notification so you know it started.
Set sh = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")
folder = fso.GetParentFolderName(WScript.ScriptFullName) & "\"
electron = folder & "node_modules\electron\dist\electron.exe"
If Not fso.FileExists(electron) Then
  MsgBox "remotwa cannot start: run 'npm install' in " & folder & " first.", 16, "remotwa"
  WScript.Quit 1
End If
sh.CurrentDirectory = folder
If Not fso.FileExists(folder & "..\web\dist\index.html") Then sh.Run "cmd /c npm run build:web", 0, True
If Not fso.FileExists(folder & "..\web\dist\index.html") Then
  MsgBox "remotwa cannot start: the web app is not built. Run 'npm run build:web' in " & folder, 16, "remotwa"
  WScript.Quit 1
End If
sh.Run """" & electron & """ """ & fso.GetParentFolderName(WScript.ScriptFullName) & """", 0, False
