// Compiled locally by register-review-task.ps1 as a Windows GUI executable.
using System;
using System.Diagnostics;
using System.IO;
using System.Reflection;

[assembly: AssemblyDescription("agent-harness-kit review launcher __BUILD_ID__")]

internal static class ReviewLauncher
{
    private static int Main(string[] args)
    {
        try
        {
            if (args.Length != 0) return 64;
            string bin = AppDomain.CurrentDomain.BaseDirectory;
            string script = Path.Combine(bin, "review-operator.mjs");
            if (!File.Exists(script)) return 126;
            var start = new ProcessStartInfo {
                FileName = @"__NODE_PATH__",
                Arguments = "\"" + script + "\" --once",
                WorkingDirectory = Path.GetFullPath(Path.Combine(bin, "..")),
                UseShellExecute = false,
                CreateNoWindow = true
            };
            start.EnvironmentVariables.Remove("NODE_OPTIONS");
            start.EnvironmentVariables.Remove("NODE_PATH");
            using (Process child = Process.Start(start))
            {
                child.WaitForExit();
                return child.ExitCode;
            }
        }
        catch (Exception)
        {
            // Task Scheduler records this code. No exception dialog or sensitive log.
            return 125;
        }
    }
}
