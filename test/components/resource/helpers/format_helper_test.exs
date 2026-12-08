# SPDX-FileCopyrightText: 2020 ash_admin contributors <https://github.com/ash-project/ash_admin/graphs/contributors>
#
# SPDX-License-Identifier: MIT

defmodule AshAdmin.Test.Components.Resource.Helpers.FormatHelperTest do
  # Toggles the global `:timezone_picker` config.
  use ExUnit.Case, async: false

  alias AshAdmin.Components.Resource.Helpers.FormatHelper

  defp enable_timezone_picker(_context) do
    Application.put_env(:ash_admin, :timezone_picker, true)
    on_exit(fn -> Application.delete_env(:ash_admin, :timezone_picker) end)
    :ok
  end

  describe "format_attribute/3" do
    setup do
      formats = [expires_at: {AshAdmin.Test.Post.AdminFieldFormats, :format_field, [:expires_at]}]

      record =
        AshAdmin.Test.Post
        |> Ash.Changeset.for_create(:create, %{
          body: "Welcome!",
          expires_at: ~U[2024-11-09 19:49:30.885627Z]
        })
        |> Ash.create!()

      attribute =
        AshAdmin.Test.Post
        |> Ash.Resource.Info.attributes()
        |> Enum.find(&(&1.name == :expires_at))

      %{formats: formats, record: record, attribute: attribute}
    end

    test "format without given formats", %{record: record, attribute: attribute} do
      assert "2024-11-09T19:49:30.885627Z" == FormatHelper.format_attribute([], record, attribute)
    end

    test "format without given formats, with the timezone picker enabled", %{
      record: record,
      attribute: attribute
    } do
      enable_timezone_picker(%{})
      assert {:safe, iodata} = FormatHelper.format_attribute([], record, attribute)

      assert IO.iodata_to_binary(iodata) ==
               ~s(<time datetime="2024-11-09T19:49:30.885627Z" title="2024-11-09T19:49:30.885627Z" data-utc-datetime>2024-11-09T19:49:30.885627Z</time>)
    end

    test "format with given formats", %{formats: formats, record: record, attribute: attribute} do
      assert "2024-11-09 19:49:30.885627" ==
               FormatHelper.format_attribute(formats, record, attribute)
    end
  end

  describe "datetime formatting" do
    setup :enable_timezone_picker

    test "marks a DateTime for the browser to show in the picked time zone" do
      assert {:safe, iodata} = FormatHelper.datetime(~U[2026-12-05 13:19:59Z])

      assert IO.iodata_to_binary(iodata) ==
               ~s(<time datetime="2026-12-05T13:19:59Z" title="2026-12-05T13:19:59Z" data-utc-datetime>2026-12-05T13:19:59Z</time>)
    end

    test "leaves NaiveDateTime alone, as it has no zone to convert from" do
      record = %{at: ~N[2026-12-05 13:19:59]}

      assert FormatHelper.format_attribute([], record, %{name: :at, type: Ash.Type.NaiveDatetime}) ==
               "2026-12-05T13:19:59"
    end

    test "marks each DateTime in an array" do
      record = %{at: [~U[2026-12-05 13:19:59Z], ~U[2026-12-06 00:00:00Z]]}
      attribute = %{name: :at, type: {:array, Ash.Type.UtcDatetime}}

      assert {:safe, iodata} = FormatHelper.format_attribute([], record, attribute)
      html = IO.iodata_to_binary(iodata)

      assert html =~ ~s(<time datetime="2026-12-05T13:19:59Z")
      assert html =~ ~s(</time>, <time datetime="2026-12-06T00:00:00Z")
    end
  end

  describe "datetime formatting with the timezone picker disabled (the default)" do
    test "leaves each DateTime in an array as plain text" do
      record = %{at: [~U[2026-12-05 13:19:59Z], ~U[2026-12-06 00:00:00Z]]}
      attribute = %{name: :at, type: {:array, Ash.Type.UtcDatetime}}

      assert {:safe, iodata} = FormatHelper.format_attribute([], record, attribute)

      assert IO.iodata_to_binary(iodata) ==
               "2026-12-05T13:19:59Z, 2026-12-06T00:00:00Z"
    end
  end

  describe "array formatting" do
    test "renders {:array, :integer} with negative integers without crashing" do
      record = %{numbers: [-3, 0, 3, 7]}
      attribute = %{name: :numbers, type: {:array, :integer}}

      assert {:safe, iodata} = FormatHelper.format_attribute([], record, attribute)
      assert IO.iodata_to_binary(iodata) == "-3, 0, 3, 7"
    end

    test "renders {:array, :integer} with byte-range integers as numbers, not bytes" do
      record = %{numbers: [1, 2, 3]}
      attribute = %{name: :numbers, type: {:array, :integer}}

      assert {:safe, iodata} = FormatHelper.format_attribute([], record, attribute)
      assert IO.iodata_to_binary(iodata) == "1, 2, 3"
    end

    test "renders {:array, :string} as a comma-separated list" do
      record = %{tags: ["a", "b", "c"]}
      attribute = %{name: :tags, type: {:array, :string}}

      assert {:safe, iodata} = FormatHelper.format_attribute([], record, attribute)
      assert IO.iodata_to_binary(iodata) == "a, b, c"
    end

    test "html-escapes string entries" do
      record = %{tags: ["<script>", "ok"]}
      attribute = %{name: :tags, type: {:array, :string}}

      assert {:safe, iodata} = FormatHelper.format_attribute([], record, attribute)
      assert IO.iodata_to_binary(iodata) == "&lt;script&gt;, ok"
    end

    test "renders nil array value as empty string" do
      record = %{numbers: nil}
      attribute = %{name: :numbers, type: {:array, :integer}}

      assert "" == FormatHelper.format_attribute([], record, attribute)
    end

    test "renders empty array as empty string" do
      record = %{numbers: []}
      attribute = %{name: :numbers, type: {:array, :integer}}

      assert "" == FormatHelper.format_attribute([], record, attribute)
    end
  end
end
