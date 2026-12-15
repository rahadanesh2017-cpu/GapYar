; GapYar Inno Setup script
; Compile with Inno Setup 6 (https://jrsoftware.org/isinfo.php)
; The distribution folder (with GapYar.exe, server\, public\, models\, bin-cpu\, ...)
; must be placed next to this script, or set DIST_DIR before compiling.

#ifndef DIST_DIR
  #define DIST_DIR "..\rag-dist"
#endif

#define MyAppName "GapYar"
#define MyAppVersion "1.1.0"
#define MyAppPublisher "Morteza Nemati"
#define MyAppExeName "GapYar.exe"

[Setup]
AppId={{8B6A3C2E-5F4D-4A9B-8E7C-1D2E3F4A5B6C}
AppName={#MyAppName}
AppVersion={#MyAppVersion}
AppPublisher={#MyAppPublisher}
DefaultDirName={autopf}\{#MyAppName}
DefaultGroupName={#MyAppName}
DisableProgramGroupPage=yes
OutputBaseFilename=GapYar-Setup-{#MyAppVersion}
Compression=lzma
SolidCompression=yes
DiskSpanning=yes
; Keep each slice at 400 MB: a dropped connection costs at most ~30 min of
; retry time, while every file stays well under the 2 GB GitHub Release limit
DiskSliceSize=400000000
SlicesPerDisk=1
WizardStyle=modern
ArchitecturesInstallIn64BitMode=x64
PrivilegesRequired=lowest
UninstallDisplayIcon={app}\{#MyAppExeName}
SetupIconFile={#DIST_DIR}\ai.ico

[Languages]
Name: "english"; MessagesFile: "compiler:Default.isl"

[Tasks]
Name: "desktopicon"; Description: "{cm:CreateDesktopIcon}"; GroupDescription: "{cm:AdditionalIcons}"; Flags: unchecked

[Files]
Source: "{#DIST_DIR}\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[Icons]
Name: "{group}\{#MyAppName}"; Filename: "{app}\{#MyAppExeName}"
Name: "{group}\{cm:UninstallProgram,{#MyAppName}}"; Filename: "{uninstallexe}"
Name: "{autodesktop}\{#MyAppName}"; Filename: "{app}\{#MyAppExeName}"; Tasks: desktopicon

[Run]
Filename: "{app}\{#MyAppExeName}"; Description: "{cm:LaunchProgram,{#StringChange(MyAppName, '&', '&&')}}"; Flags: nowait postinstall skipifsilent

[Code]
// Optional: check for Node/llama runtime before install



